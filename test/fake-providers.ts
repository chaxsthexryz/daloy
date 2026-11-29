import { createHash, createPublicKey, createVerify, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createFakeShopify } from "./fake-shopify";

/**
 * A fake Google (token endpoint and Sheets API), Slack Web API, Microsoft sign-in, Microsoft Graph and Teams Workflows
 * on one local port, for tests. Nothing here talks to the real services. The Google side checks the service account's JWT signature, so a wrong key fails like it would.
 *
 * once(path, behaviour) makes the next matching call misbehave:
 * - { status, body, headers }: answer with that instead.
 * - "hang": never answer and do nothing (the call was not received).
 * - "hang-after": do the write, then never answer (the provider accepted it, the caller timed out).
 * - { late: ms }: hold the call, do the write after ms (after the caller gave up), and never answer.
 * - { heldUntil }: do the write now and answer when the promise settles; with status, write nothing and answer that then.
 *
 * once(path, behaviour, skip) lets the first `skip` matching calls through, so a test can fail only the second file of a Drive save.
 *
 * Drive: a folder is in a shared drive (sharedDriveId) or not. Like Google, a service account cannot own files, so an upload to a folder with no shared drive fails with 403 storageQuotaExceeded.
 *
 * Google OAuth (decision 0060): add the app with addOAuthApp("google"). Its access tokens work on the Sheets and Drive
 * fakes as that user, with drive.file rules: a file the user did not pick (is not an editor of) answers 404, and an
 * upload may go to My Drive. Creating a spreadsheet or folder makes the user its editor, like a file the app created.
 *
 * Sheets developer metadata follows Google: a spreadsheets.batchUpdate is all or nothing, and creating metadata with an
 * id that already exists in the spreadsheet fails the whole batch with 400.
 */
/**
 * A generic OAuth 2.0 app at /oauth/<name>/{authorize,token,revoke,userinfo}, for the shared OAuth core (decision 0058).
 * Later phases add an app with oauthApp("<name>", { ...overrides }) in the `oauth` list below and point their provider
 * definition at fake.oauthUrls("<name>"). The fields are the knobs a test turns:
 * - consent: what the authorize page answers. "narrow" grants only grantScopes.
 * - rotation: "none" keeps the refresh token, "rotate" hands out a new one and keeps the old working, "strict" hands out
 *   a new one and refuses the old (reuse), unless keepPrevious lets the previous one through once more.
 * - expiresIn: access token lifetime in seconds (undefined: never expires). refresh: whether refresh tokens exist.
 * 429, 5xx and slow answers come from once("/oauth/<name>/token", ...), like every other fake endpoint.
 */
function oauthApp(name: string, o: { expiresIn?: number; rotation?: "none" | "rotate" | "strict"; refresh?: boolean; clientAuth?: "basic"; bodyFormat?: "json"; requirePkce?: boolean } = {}) {
  return {
    name,
    /** What the token endpoint insists on, like the real ones: client credentials in a Basic header, a JSON body, a PKCE challenge at consent. */
    clientAuth: o.clientAuth,
    bodyFormat: o.bodyFormat,
    requirePkce: o.requirePkce ?? false,
    /** How each token and revoke call arrived, without any secret: for assertions about the wire format. */
    seen: [] as { endpoint: string; basic: boolean; json: boolean; fields: string[]; notionVersion: boolean }[],
    clientId: `${name}-client-id`,
    clientSecret: `${name}-client-secret`,
    user: { id: `${name}-user-1`, email: `ana@${name}.example` },
    /** userinfo's email_verified (Gmail refuses an address Google did not verify). */
    emailVerified: true,
    consent: "grant" as "grant" | "declined" | "admin_required" | "narrow",
    grantScopes: [] as string[],
    rotation: o.rotation ?? "strict",
    keepPrevious: false,
    expiresIn: "expiresIn" in o ? o.expiresIn : 3600,
    refresh: o.refresh ?? true,
    revokeStatus: 200,
    codes: new Map<string, { challenge: string; redirectUri: string; scope: string; user: { id: string; email: string } }>(),
    refreshTokens: new Map<string, { scope: string; user: { id: string; email: string } }>(),
    previous: new Map<string, { scope: string; user: { id: string; email: string } }>(),
    accessTokens: new Map<string, { id: string; email: string }>(),
    revoked: [] as string[],
    tokenCalls: 0,
  };
}

type Behaviour = { status: number; body: unknown; headers?: Record<string, string> } | "hang" | "hang-after" | { late: number } | { heldUntil: Promise<unknown>; status?: number; body?: unknown };
type SheetMeta = { metadataId: number; metadataKey: string; metadataValue?: string; location: { sheetId: number }; visibility: string };

export type FakeProviders = Awaited<ReturnType<typeof startFakeProviders>>;

export async function startFakeProviders(port = 0) {
  const keys = new Map<string, KeyObject>(); // service account email -> public key
  const revoked = new Set<string>();
  const tokens = new Map<string, string>(); // access token -> email
  const sheets = new Map<string, { title: string; tabs: Map<string, string[][]>; editors: Set<string>; metadata: Map<number, SheetMeta> }>();
  const slack = { token: "", team: "Lim Dental", channels: [{ id: "C0REQ", name: "office-requests", is_member: true }], messages: [] as { channel: string; text: string; ts: string }[], revoked: false, installs: new Map<string, { teamId: string; team: string }>(), revokedInstalls: [] as string[] };
  const telegram = {
    token: "",
    bot: "daloy_test_bot",
    chats: [{ id: -1001234567890, title: "Office team" }] as { id: number; title: string }[],
    updates: [] as Record<string, unknown>[],
    webhook: false,
    // T9: setWebhook's address and secret_token, a refused address, the files getFile knows, and a file server that is down.
    webhookUrl: "",
    webhookSecret: "",
    denyWebhook: false,
    files: new Map<string, { path: string; data: Buffer; hideSize?: boolean }>(),
    fileDown: false,
    messages: [] as { chat: string; text: string; id: number }[],
    revoked: false,
  };
  const unisms = { secretKey: "", messages: [] as { id: string; recipient: string; content: string; senderId: string; metadata?: Record<string, unknown> }[], revoked: false };
  // Meta Messenger & Instagram Graph API + CDN fake (N16, decision 0075).
  // Shopify Admin GraphQL API (decision 0105): the handler and state live in fake-shopify.ts.
  const shopify = createFakeShopify();
  const meta = {
    token: "",
    pageId: "100200300",
    pageName: "kymavo Test Page",
    revoked: false,
    messages: [] as { recipientId: string; text: string; messagingType: string; messageId: string; quickReplies?: { content_type: string; title: string; payload: string }[] }[],
    cdnFiles: new Map<string, { contentType: string; data: Buffer }>(),
  };
  const whatsapp = {
    token: "",
    phoneNumberId: "9988776655",
    displayPhone: "+63 917 000 0999",
    verifiedName: "kymavo Resort",
    revoked: false,
    messages: [] as { to: string; type: string; text?: string; template?: { name: string; language?: { code?: string }; components?: unknown[] }; interactive?: unknown; messageId: string }[],
    media: new Map<string, { url: string }>(),
  };
  // Airtable, Notion and Trello (N15, decision 0046): a bearer or key/token check, one target each, and the records added.
  // The OAuth pickers (decision 0062) list what is here: bases and tables for Airtable, databases for Notion, boards and lists for Trello.
  const airtable = {
    token: "",
    base: "appFAKEBASE000001",
    table: "tblFAKETABLE00001",
    records: [] as { id: string; baseId?: string; tableId?: string; createdTime?: string; fields: Record<string, unknown> }[],
    revoked: false,
    bases: [
      { id: "appFAKEBASE000001", name: "Office", permissionLevel: "create", tables: [{ id: "tblFAKETABLE00001", name: "Requests" }, { id: "tblFAKETABLE00002", name: "Archive" }] },
      { id: "appFAKEBASE000002", name: "Read only base", permissionLevel: "read", tables: [{ id: "tblFAKETABLE00003", name: "Secrets" }] },
      { id: "appFAKEBASE000003", name: "Second base", permissionLevel: "edit", tables: [{ id: "tblFAKETABLE00004", name: "Leads" }] },
    ],
  };
  const notion = {
    token: "",
    database: "0123456789abcdef0123456789abcdef",
    title: "Office requests",
    titleProperty: "Name",
    pages: [] as { id: string; databaseId?: string; createdTime?: string; lastEditedTime?: string; url?: string; properties: Record<string, unknown> }[],
    revoked: false,
    more: [{ id: "fedcba9876543210fedcba9876543210", title: "Leads", titleProperty: "Lead name" }],
    workspace: "Lim Dental Workspace",
  };
  const trello = {
    key: "",
    token: "",
    username: "daloy_tester",
    list: "5f0000000000000000000001",
    listName: "To do",
    cards: [] as { id: string; idList?: string; name: string; desc: string; dateLastActivity?: string; url?: string; shortUrl?: string }[],
    actions: [] as { id: string; type: string; date: string; data: { card: { id: string; name: string }; list?: { id: string; name: string }; listBefore?: { id: string; name: string }; listAfter?: { id: string; name: string }; board?: { id: string; name: string } } }[],
    revoked: false,
    boards: [
      { id: "5f0000000000000000000010", name: "Office", lists: [{ id: "5f0000000000000000000001", name: "To do", closed: false }, { id: "5f0000000000000000000002", name: "Doing", closed: false }, { id: "5f0000000000000000000004", name: "Old list", closed: true }] },
      { id: "5f0000000000000000000011", name: "Home", lists: [{ id: "5f0000000000000000000003", name: "Chores", closed: false }] },
    ],
  };
  // Microsoft: consent decides what the authorize page answers. Every refresh hands out a new refresh token; like the
  // real service, the old one keeps working until it is revoked (refreshTokens.clear()).
  const microsoft = {
    clientId: "fake-client-id",
    clientSecret: "fake-client-secret",
    user: { id: "ms-user-ana", mail: "ana@contoso.example", displayName: "Ana Lim" },
    consent: "grant" as "grant" | "admin_required" | "declined",
    grantScopes: null as string[] | null,
    mailboxEnabled: true,
    codes: new Map<string, { challenge: string; redirectUri: string; scope: string }>(),
    refreshTokens: new Set<string>(),
    accessTokens: new Set<string>(),
    sent: [] as { to: string; subject: string; text: string }[],
    folders: [
      { id: "inbox", displayName: "Inbox" },
      { id: "sentitems", displayName: "Sent Items" },
      { id: "orders-folder", displayName: "Orders" },
    ] as { id: string; displayName: string }[],
    inbox: [] as {
      id: string;
      internetMessageId?: string;
      from: string;
      fromName?: string;
      replyTo?: string;
      to?: string[];
      subject: string;
      text: string;
      receivedDateTime: string;
      parentFolderId?: string;
      isDraft?: boolean;
    }[],
  };
  // Google Calendar: events by calendar id then event id. Like Google, a deleted event stays as "cancelled" and its id cannot be inserted again.
  type CalendarEvent = { id: string; status: "confirmed" | "cancelled"; summary?: string; description?: string; start?: { dateTime?: string; date?: string; timeZone?: string }; end?: { dateTime?: string; date?: string; timeZone?: string }; created?: string; updated?: string };
  // createdBy is the Google sign-in that made the calendar through calendars.insert: with calendar.app.created (decision 0064) that is the only kind a sign-in may use.
  const calendars = new Map<string, { title: string; editors: Set<string>; events: Map<string, CalendarEvent>; createdBy?: string }>();
  // Google Drive: folders by id, and the files saved into them (bytes are kept as a hash, not stored).
  const driveFolders = new Map<string, { name: string; editors: Set<string>; sharedDriveId: string | null }>();
  const driveFiles: { id: string; name: string; parent: string; mimeType: string; size: number; sha256: string }[] = [];
  // G2 (decision 0127): when each file was created and its bytes, for files.list by folder and alt=media downloads.
  const driveMeta = new Map<string, { createdTime: string; data: Buffer }>();
  // M1 (decision 0139): Google Sheets copies kymavo made of an Excel file in My Drive, by id, until it deletes them.
  const sheetCopies = new Map<string, { name: string; data: Buffer; owner: string }>();
  // keys: Idempotency-Key -> stored response. busy: session ids whose expire answers 400 (a payment in progress).
  const paymongo = { sessions: [] as { id: string; amount: number; status?: "active" | "expired" }[], keys: new Map<string, unknown>(), busy: new Set<string>() };
  // Discord incoming webhooks (phase I1): id -> token for the webhooks that exist, and what was posted. A deleted webhook answers 404.
  const discord = { hooks: new Map<string, string>(), posts: [] as { id: string; content: string; allowedMentions: unknown }[] };
  // Google Docs through Drive and the Docs API (phase I1): documents by id, with drive.file rules (only an editor may copy or edit one).
  type DocFile = { name: string; text: string; editors: Set<string>; parents: string[]; appProperties: Record<string, string>; template: boolean };
  const docFiles = new Map<string, DocFile>();
  const teams = { flows: new Set(["flow-purchasing"]), posts: [] as { flow: string; text: string }[] };
  // Gmail API (decision 0063 + G3): messages sent and fake inbox messages/labels for polling tests.
  const gmail = {
    sent: [] as { id: string; user: string; raw: string }[],
    labels: [
      { id: "INBOX", name: "INBOX" },
      { id: "SENT", name: "SENT" },
      { id: "Label_orders", name: "Orders" },
    ] as { id: string; name: string }[],
    inbox: [] as {
      id: string;
      threadId?: string;
      labelIds?: string[];
      from: string;
      replyTo?: string;
      to?: string[];
      subject: string;
      text: string;
      messageId?: string;
      inReplyTo?: string;
      references?: string[];
      internalDate: string;
    }[],
  };
  // "v2" is Slack's "Connect Slack" install (/oauth/v2/authorize, and /api/oauth.v2.access below): bot tokens that never expire.
  // Its user stands for the installing workspace: id is the team id and email the team name.
  // The record apps' consent and token endpoints, as the real ones want them (decision 0062).
  const oauth: Record<string, ReturnType<typeof oauthApp>> = {
    test: oauthApp("test"),
    v2: oauthApp("v2", { refresh: false, expiresIn: undefined }),
    airtable: oauthApp("airtable", { clientAuth: "basic", requirePkce: true }),
    notion: oauthApp("notion", { clientAuth: "basic", bodyFormat: "json" }),
    trello: oauthApp("trello", { bodyFormat: "json", requirePkce: true }),
  };
  oauth.v2!.user = { id: "T0INSTALL1", email: "Acme Dental" };
  const bearerOf = (req: IncomingMessage) => (req.headers.authorization ?? "").replace(/^Bearer /, "");
  /** Who an OAuth access token issued by a record app belongs to; undefined for anything else. */
  const oauthWho = (name: string, req: IncomingMessage) => oauth[name]?.accessTokens.get(bearerOf(req));
  const dashed = (id: string) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  const pending: { path: string; behaviour: Behaviour; skip: number }[] = [];
  const calls: string[] = [];
  const hanging = new Set<ServerResponse>();
  let seq = 0;

  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
  };
  const googleError = (res: ServerResponse, code: number, status: string, message: string) => json(res, code, { error: { code, status, message } });
  /** Who a Google bearer token belongs to: a service account, or a user of the Google OAuth app (drive.file). */
  const googleCaller = (req: IncomingMessage) => {
    const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    const sa = tokens.get(token);
    if (sa) return { email: sa, oauth: false };
    const user = oauth.google?.accessTokens.get(token);
    return user ? { email: user.email, oauth: true } : null;
  };

  async function body(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  function verifyJwt(assertion: string): string | null {
    const [h, p, s] = assertion.split(".");
    if (!h || !p || !s) return null;
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as { iss: string; exp: number };
    const key = keys.get(claims.iss);
    if (!key || revoked.has(claims.iss) || claims.exp * 1000 < Date.now()) return null;
    const ok = createVerify("RSA-SHA256").update(`${h}.${p}`).verify(key, Buffer.from(s, "base64url"));
    return ok ? claims.iss : null;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const path = decodeURIComponent(url.pathname);
    const bytes = await body(req);
    const raw = bytes.toString("utf8");
    calls.push(`${req.method} ${path}`);
    const i = pending.findIndex((p) => path.includes(p.path) && (p.skip > 0 ? (p.skip--, false) : true));
    const behaviour = i >= 0 ? pending.splice(i, 1)[0]!.behaviour : undefined;
    if (behaviour === "hang") return void hanging.add(res);
    const late = typeof behaviour === "object" && "late" in behaviour;
    const held = typeof behaviour === "object" && "heldUntil" in behaviour ? behaviour : undefined;
    if (held?.status !== undefined) {
      await held.heldUntil;
      return json(res, held.status, held.body);
    }
    if (typeof behaviour === "object" && "status" in behaviour && !("heldUntil" in behaviour)) return json(res, behaviour.status, behaviour.body, behaviour.headers);
    if (late) await new Promise((r) => setTimeout(r, behaviour.late));
    const answer = (status: number, b: unknown, headers?: Record<string, string>) =>
      behaviour === "hang-after" || late ? void hanging.add(res) : held ? void held.heldUntil.then(() => json(res, status, b, headers)) : json(res, status, b, headers);

    // For the e2e suite, whose tests run in other processes: read counts, and take the Slack app out of the channel.
    if (path === "/__control") {
      if (req.method === "POST") {
        const c = JSON.parse(raw) as { sheetAppend?: { id: string; tab: string; row: string[] }; slackMember?: boolean; slackConsent?: "grant" | "declined"; microsoftConsent?: typeof microsoft.consent; unismsRevoked?: boolean };
        if (c.sheetAppend) sheets.get(c.sheetAppend.id)?.tabs.get(c.sheetAppend.tab)?.push(c.sheetAppend.row);
        if (c.slackMember !== undefined) slack.channels[0]!.is_member = c.slackMember;
        if (c.slackConsent) oauth.v2!.consent = c.slackConsent;
        if (c.microsoftConsent) microsoft.consent = c.microsoftConsent;
        if (c.unismsRevoked !== undefined) unisms.revoked = c.unismsRevoked;
      }
      return json(res, 200, {
        driveFiles,
        calendarEvents: [...calendars.values()].flatMap((c) => [...c.events.values()]),
        sheetRows: [...sheets.values()].flatMap((s) => [...s.tabs.values()].flat()).length,
        slackMessages: slack.messages.map((m) => m.text),
        slackInstalls: slack.installs.size,
        slackRevokedInstalls: slack.revokedInstalls.length,
        outlookMessages: microsoft.sent,
        teamsPosts: teams.posts.map((p) => p.text),
        telegramMessages: telegram.messages.map((m) => m.text),
        unismsMessages: unisms.messages,
        metaMessages: meta.messages,
        paymongoSessions: paymongo.sessions,
        shopifyProducts: shopify.state.products,
        shopifyWebhooks: shopify.state.webhooks,
        airtableRecords: airtable.records.map((r) => r.fields),
        notionPages: notion.pages.map((p) => p.properties),
        trelloCards: trello.cards.map((c) => c.name),
        gmailMessages: gmail.sent,
      });
    }

    // Generic OAuth apps (see oauthApp above).
    // The record apps answer at the real providers' own paths (decision 0062).
    const real = [/^\/(airtable)-login\/oauth2\/v1\/(authorize|token)$/, /^\/(atlassian)\/(authorize|oauth\/token)$/].map((re) => re.exec(path)).find(Boolean);
    const notionOauth = /^\/v1\/oauth\/(authorize|token|revoke)$/.exec(path);
    const oa = real ? [path, real[1] === "atlassian" ? "trello" : real[1], real[2] === "oauth/token" ? "token" : real[2]] : notionOauth ? [path, "notion", notionOauth[1]] : /^\/oauth\/([\w-]+)\/(authorize|token|revoke|userinfo)$/.exec(path);
    const app = oa && oauth[oa[1]!];
    if (oa && app) {
      const endpoint = oa[2];
      if (endpoint === "authorize") {
        const q = url.searchParams;
        const back = new URL(q.get("redirect_uri") ?? "http://invalid");
        back.searchParams.set("state", q.get("state") ?? "");
        if (q.get("client_id") !== app.clientId) back.searchParams.set("error", "invalid_client");
        else if (app.requirePkce && (!q.get("code_challenge") || q.get("code_challenge_method") !== "S256")) back.searchParams.set("error", "invalid_request");
        else if (app.consent === "declined") back.searchParams.set("error", "access_denied");
        else if (app.consent === "admin_required") {
          back.searchParams.set("error", "access_denied");
          back.searchParams.set("error_description", "admin approval required");
        } else {
          const code = `${app.name}-code-${++seq}`;
          const scope = app.consent === "narrow" ? app.grantScopes.join(" ") : (q.get("scope") ?? "");
          app.codes.set(code, { challenge: q.get("code_challenge") ?? "", redirectUri: q.get("redirect_uri") ?? "", scope, user: { ...app.user } });
          back.searchParams.set("code", code);
        }
        res.writeHead(302, { location: back.toString() }).end();
        return;
      }
      const isJson = (req.headers["content-type"] ?? "").includes("json");
      const form = new URLSearchParams(isJson ? Object.entries(JSON.parse(raw || "{}") as Record<string, unknown>).map(([k, v]) => [k, String(v)]) : raw);
      const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "");
      const [basicId, basicSecret] = basic ? Buffer.from(basic[1]!, "base64").toString().split(":") : [];
      if (endpoint !== "userinfo" && endpoint !== "authorize") app.seen.push({ endpoint: String(endpoint), basic: !!basic, json: isJson, fields: [...form.keys()], notionVersion: !!req.headers["notion-version"] });
      if (endpoint === "userinfo") {
        const who = app.accessTokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
        return who ? json(res, 200, { sub: who.id, email: who.email, email_verified: app.emailVerified }) : json(res, 401, { error: "invalid_token" });
      }
      if (app.bodyFormat === "json" && !isJson) return json(res, 400, { error: "invalid_request" });
      if (app.clientAuth === "basic" && !basic) return json(res, 401, { error: "invalid_client" });
      if ((basic ? basicId : form.get("client_id")) !== app.clientId || (basic ? basicSecret : form.get("client_secret")) !== app.clientSecret) return json(res, 401, { error: "invalid_client" });
      if (endpoint === "revoke") {
        const token = form.get("token") ?? "";
        app.revoked.push(token);
        if (app.revokeStatus !== 200) return json(res, app.revokeStatus, { error: "server_error" });
        if (app.name === "notion" && !app.accessTokens.has(token)) return json(res, 400, { error: "invalid_request" });
        app.refreshTokens.delete(token);
        app.accessTokens.delete(token);
        return json(res, 200, {});
      }
      app.tokenCalls++;
      const invalidGrant = () => json(res, 400, { error: "invalid_grant", error_description: "The grant is invalid, expired, revoked or was used before." });
      let grant: { scope: string; user: { id: string; email: string } };
      let refreshToken: string | undefined;
      if (form.get("grant_type") === "authorization_code") {
        const c = app.codes.get(form.get("code") ?? "");
        app.codes.delete(form.get("code") ?? "");
        if (app.requirePkce && !form.get("code_verifier")) return invalidGrant();
        const pkceOk = !c?.challenge || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === c.challenge;
        if (!c || c.redirectUri !== form.get("redirect_uri") || !pkceOk) return invalidGrant();
        grant = c;
        if (app.refresh) refreshToken = `${app.name}-refresh-${++seq}`;
      } else if (form.get("grant_type") === "refresh_token") {
        const old = form.get("refresh_token") ?? "";
        const live = app.refreshTokens.get(old) ?? (app.keepPrevious ? app.previous.get(old) : undefined);
        if (!live) return invalidGrant();
        grant = live;
        if (app.rotation !== "none") {
          refreshToken = `${app.name}-refresh-${++seq}`;
          if (app.rotation === "strict") {
            app.refreshTokens.delete(old);
            app.previous.clear();
            if (app.keepPrevious) app.previous.set(old, live);
          }
        }
      } else return json(res, 400, { error: "unsupported_grant_type" });
      const access = `${app.name}-access-${++seq}`;
      app.accessTokens.set(access, grant.user);
      if (refreshToken) app.refreshTokens.set(refreshToken, grant);
      return answer(200, { token_type: "Bearer", access_token: access, ...(refreshToken ? { refresh_token: refreshToken } : {}), ...(app.expiresIn === undefined ? {} : { expires_in: app.expiresIn }), scope: grant.scope });
    }

    // Gmail API: send, labels, messages list & message get.
    if (path === "/gmail/v1/users/me/messages/send" && req.method === "POST") {
      const user = oauth.google?.accessTokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!user) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const message = (JSON.parse(raw) as { raw?: string }).raw;
      if (!message) return googleError(res, 400, "INVALID_ARGUMENT", "Recipient address required");
      const id = `gmail-${++seq}`;
      gmail.sent.push({ id, user: user.email, raw: Buffer.from(message, "base64url").toString("utf8") });
      return answer(200, { id, threadId: id, labelIds: ["SENT"] });
    }
    if (path === "/gmail/v1/users/me/labels" && req.method === "GET") {
      const user = oauth.google?.accessTokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!user) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      return answer(200, { labels: gmail.labels });
    }
    if (path === "/gmail/v1/users/me/messages" && req.method === "GET") {
      const user = oauth.google?.accessTokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!user) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const q = url.searchParams.get("q") ?? "";
      const afterSec = Number(/after:(\d+)/.exec(q)?.[1] ?? "0");
      const wantLabels = url.searchParams.getAll("labelIds");
      const maxResults = Math.min(Number(url.searchParams.get("maxResults") ?? "20"), 100);
      const matched = gmail.inbox
        .filter((m) => (afterSec ? Number(m.internalDate) >= afterSec * 1000 : true))
        .filter((m) => wantLabels.length === 0 || wantLabels.every((l) => (m.labelIds ?? ["INBOX"]).includes(l)))
        .sort((a, b) => Number(b.internalDate) - Number(a.internalDate));
      return answer(200, {
        messages: matched.slice(0, maxResults).map((m) => ({ id: m.id, threadId: m.threadId ?? m.id })),
        ...(matched.length > maxResults ? { nextPageToken: "next" } : {}),
      });
    }
    const gmailGet = /^\/gmail\/v1\/users\/me\/messages\/([^/]+)$/.exec(path);
    if (gmailGet && req.method === "GET") {
      const user = oauth.google?.accessTokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!user) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const m = gmail.inbox.find((x) => x.id === gmailGet[1]);
      if (!m) return googleError(res, 404, "NOT_FOUND", "Requested entity was not found.");
      const headers = [
        { name: "From", value: m.from },
        ...(m.replyTo ? [{ name: "Reply-To", value: m.replyTo }] : []),
        { name: "To", value: (m.to ?? [user.email]).join(", ") },
        { name: "Subject", value: m.subject },
        ...(m.messageId ? [{ name: "Message-ID", value: m.messageId }] : []),
        ...(m.inReplyTo ? [{ name: "In-Reply-To", value: m.inReplyTo }] : []),
        ...(m.references?.length ? [{ name: "References", value: m.references.join(" ") }] : []),
      ];
      return answer(200, {
        id: m.id,
        threadId: m.threadId ?? m.id,
        labelIds: m.labelIds ?? ["INBOX"],
        internalDate: m.internalDate,
        snippet: m.text.slice(0, 120),
        payload: {
          mimeType: "text/plain",
          headers,
          body: { data: Buffer.from(m.text, "utf8").toString("base64url") },
        },
      });
    }

    // Microsoft identity platform v2.0, for any tenant: authorize (consents at once, or answers like a blocked
    // tenant), token (authorization code with PKCE, and refresh), and the admin consent page.
    const msPath = /^\/ms\/[^/]+\/(v2\.0\/adminconsent|oauth2\/v2\.0\/authorize|oauth2\/v2\.0\/token)$/.exec(path)?.[1];
    if (msPath === "v2.0/adminconsent") {
      const back = new URL(url.searchParams.get("redirect_uri") ?? "http://invalid");
      back.searchParams.set("admin_consent", "True");
      back.searchParams.set("tenant", "contoso");
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (msPath === "oauth2/v2.0/authorize") {
      const q = url.searchParams;
      const back = new URL(q.get("redirect_uri") ?? "http://invalid");
      back.searchParams.set("state", q.get("state") ?? "");
      if (microsoft.consent === "admin_required") {
        back.searchParams.set("error", "access_denied");
        back.searchParams.set("error_description", "AADSTS90094: The grant requires admin permission.");
      } else if (microsoft.consent === "declined") {
        back.searchParams.set("error", "access_denied");
        back.searchParams.set("error_description", "AADSTS65004: User declined to consent to access the app.");
      } else {
        const code = `code-${++seq}`;
        microsoft.codes.set(code, { challenge: q.get("code_challenge") ?? "", redirectUri: q.get("redirect_uri") ?? "", scope: q.get("scope") ?? "" });
        back.searchParams.set("code", code);
      }
      res.writeHead(302, { location: back.toString() }).end();
      return;
    }
    if (msPath === "oauth2/v2.0/token") {
      const form = new URLSearchParams(raw);
      const msError = (error: string, description: string) => json(res, 400, { error, error_description: description });
      if (form.get("client_id") !== microsoft.clientId || form.get("client_secret") !== microsoft.clientSecret) return msError("invalid_client", "AADSTS7000215: Invalid client secret provided.");
      if (form.get("grant_type") === "authorization_code") {
        const c = microsoft.codes.get(form.get("code") ?? "");
        microsoft.codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        if (!c || c.redirectUri !== form.get("redirect_uri") || createHash("sha256").update(verifier).digest("base64url") !== c.challenge) {
          return msError("invalid_grant", "AADSTS70008: The provided authorization code or refresh token has expired or is invalid.");
        }
      } else if (form.get("grant_type") === "refresh_token") {
        if (!microsoft.refreshTokens.has(form.get("refresh_token") ?? "")) return msError("invalid_grant", "AADSTS50173: The provided grant has expired due to it being revoked.");
      } else return msError("unsupported_grant_type", "AADSTS70003");
      const access = `ms-access-${++seq}`;
      const refresh = `ms-refresh-${++seq}`;
      microsoft.accessTokens.add(access);
      microsoft.refreshTokens.add(refresh);
      const granted = microsoft.grantScopes ? microsoft.grantScopes.join(" ") : "Mail.Send Mail.Read User.Read";
      return answer(200, { token_type: "Bearer", access_token: access, refresh_token: refresh, expires_in: 3599, scope: granted });
    }

    // Microsoft Graph v1.0: /me, /me/sendMail, /me/mailFolders, /me/messages.
    const msFolderMsgs = /^\/graph\/v1\.0\/me\/mailFolders\/([^/]+)\/messages$/.exec(path);
    if (path === "/graph/v1.0/me" || path === "/graph/v1.0/me/sendMail" || path === "/graph/v1.0/me/mailFolders" || path === "/graph/v1.0/me/messages" || msFolderMsgs) {
      if (!microsoft.accessTokens.has((req.headers.authorization ?? "").replace(/^Bearer /, ""))) {
        return json(res, 401, { error: { code: "InvalidAuthenticationToken", message: "Access token has expired or is not yet valid." } });
      }
      if (path === "/graph/v1.0/me" && req.method === "GET") return json(res, 200, { id: microsoft.user.id, displayName: microsoft.user.displayName, mail: microsoft.user.mail, userPrincipalName: microsoft.user.mail });
      if (path === "/graph/v1.0/me/mailFolders" && req.method === "GET") return answer(200, { value: microsoft.folders });
      if ((path === "/graph/v1.0/me/messages" || msFolderMsgs) && req.method === "GET") {
        const folderId = msFolderMsgs?.[1];
        if (folderId && !microsoft.folders.some((f) => f.id.toLowerCase() === folderId.toLowerCase())) {
          return json(res, 404, { error: { code: "ErrorItemNotFound", message: "The specified object was not found in the store." } });
        }
        const filter = url.searchParams.get("$filter") ?? "";
        const sinceIso = /receivedDateTime ge (\S+)/.exec(filter)?.[1] ?? "";
        const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
        const top = Math.min(Number(url.searchParams.get("$top") ?? "20"), 100);
        const matched = microsoft.inbox
          .filter((m) => (folderId ? (m.parentFolderId ?? "inbox").toLowerCase() === folderId.toLowerCase() : true))
          .filter((m) => (!Number.isNaN(sinceMs) && sinceMs > 0 ? Date.parse(m.receivedDateTime) >= sinceMs : true))
          .sort((a, b) => Date.parse(a.receivedDateTime) - Date.parse(b.receivedDateTime));
        const value = matched.slice(0, top).map((m) => ({
          id: m.id,
          internetMessageId: m.internetMessageId ?? `<${m.id}@contoso.example>`,
          subject: m.subject,
          from: { emailAddress: { name: m.fromName ?? "", address: m.from } },
          replyTo: m.replyTo ? [{ emailAddress: { address: m.replyTo } }] : [],
          toRecipients: (m.to ?? [microsoft.user.mail]).map((address) => ({ emailAddress: { address } })),
          receivedDateTime: m.receivedDateTime,
          bodyPreview: m.text.slice(0, 120),
          body: { contentType: "text", content: m.text },
          parentFolderId: m.parentFolderId ?? "inbox",
          isDraft: m.isDraft === true,
        }));
        return answer(200, { value, ...(matched.length > top ? { "@odata.nextLink": `${base}/graph/v1.0/me/messages?$skip=${top}` } : {}) });
      }
      if (!microsoft.mailboxEnabled) return json(res, 403, { error: { code: "ErrorAccessDenied", message: "Access is denied. Check credentials and try again." } });
      const { message } = JSON.parse(raw) as { message: { subject: string; body: { content: string }; toRecipients: { emailAddress: { address: string } }[] } };
      microsoft.sent.push({ to: message.toRecipients.map((r) => r.emailAddress.address).join(","), subject: message.subject, text: message.body.content });
      if (behaviour === "hang-after") return void hanging.add(res);
      res.writeHead(202).end();
      return;
    }

    // Discord incoming webhook: POST /api/webhooks/<id>/<token>?wait=true. 404 once the webhook is deleted, 400 for an empty or over-long message.
    const hook = /^\/api\/webhooks\/(\d+)\/([\w-]+)$/.exec(path);
    if (hook && req.method === "POST") {
      if (discord.hooks.get(hook[1]!) !== hook[2]) return json(res, 404, { message: "Unknown Webhook", code: 10015 });
      const m = JSON.parse(raw || "{}") as { content?: string; allowed_mentions?: unknown };
      if (!m.content || m.content.length > 2000) return json(res, 400, { message: "Cannot send an empty message", code: 50006 });
      discord.posts.push({ id: hook[1]!, content: m.content, allowedMentions: m.allowed_mentions });
      const id = String(1_100_000_000_000_000_000n + BigInt(discord.posts.length));
      return url.searchParams.get("wait") === "true" ? answer(200, { id, content: m.content, webhook_id: hook[1] }) : answer(204, {});
    }

    // read_spreadsheet (M1): a file's metadata, a Google Sheet exported as CSV, and an Excel file copied as a Google Sheet
    // into My Drive, then deleted. The fake parses no Excel: a test's "Excel" file holds CSV text, which the copy keeps.
    const drivePath = /^\/drive\/v3\/files\/([^/]+)(\/copy|\/export)?$/.exec(path);
    const inFolderFile = drivePath ? driveFiles.find((f) => f.id === drivePath[1]) : undefined;
    const copied = drivePath ? sheetCopies.get(drivePath[1]!) : undefined;
    const sheetCall = drivePath && (drivePath[2] === "/export" || (drivePath[2] === "/copy" && inFolderFile) || (!drivePath[2] && copied && req.method === "DELETE") || (!drivePath[2] && inFolderFile && req.method === "GET" && url.searchParams.get("alt") !== "media"));
    if (sheetCall) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Invalid Credentials");
      const reachable = inFolderFile ? driveFolders.get(inFolderFile.parent)?.editors.has(caller.email) : copied?.owner === caller.email;
      if (!reachable) return googleError(res, 404, "NOT_FOUND", `File not found: ${drivePath[1]}.`);
      if (req.method === "DELETE") {
        sheetCopies.delete(drivePath[1]!);
        return void res.writeHead(204).end();
      }
      if (drivePath[2] === "/copy") {
        const meta = JSON.parse(raw || "{}") as { name?: string; mimeType?: string; parents?: string[] };
        if (meta.mimeType !== "application/vnd.google-apps.spreadsheet" || meta.parents?.[0] !== "root") return googleError(res, 400, "INVALID_ARGUMENT", "Only a Google Sheets copy into My Drive here.");
        const id = `sheetcopy${String(++seq).padStart(10, "0")}`;
        sheetCopies.set(id, { name: meta.name ?? "", data: driveMeta.get(inFolderFile!.id)!.data, owner: caller.email });
        return answer(200, { id });
      }
      if (drivePath[2] === "/export") {
        const data = copied?.data ?? (inFolderFile?.mimeType === "application/vnd.google-apps.spreadsheet" ? driveMeta.get(inFolderFile.id)?.data : undefined);
        if (!data || url.searchParams.get("mimeType") !== "text/csv") return googleError(res, 400, "INVALID_ARGUMENT", "Export only supports Docs Editors files.");
        return void res.writeHead(200, { "content-type": "text/csv", "content-length": String(data.length) }).end(data);
      }
      const f = inFolderFile!;
      return answer(200, { id: f.id, name: f.name, mimeType: f.mimeType, trashed: false, ...(f.mimeType.startsWith("application/vnd.google-apps.") ? {} : { size: String(f.size) }) });
    }

    // Google Docs through Drive (copy, lookup by appProperties) and the Docs API (batchUpdate), with drive.file rules.
    const docsCopy = /^\/drive\/v3\/files\/([^/]+)\/copy$/.exec(path)?.[1];
    const docsBatch = /^\/v1\/documents\/([^/]+):batchUpdate$/.exec(path)?.[1];
    if (docsCopy || docsBatch || (path === "/drive/v3/files" && req.method === "GET")) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Invalid Credentials");
      const inFolder = /^'([\w-]+)' in parents/.exec(url.searchParams.get("q") ?? "")?.[1];
      if (path === "/drive/v3/files" && inFolder) {
        const folder = driveFolders.get(inFolder);
        if (!folder || !folder.editors.has(caller.email)) return googleError(res, 404, "NOT_FOUND", `File not found: ${inFolder}.`);
        const since = /createdTime >= '([^']+)'/.exec(url.searchParams.get("q") ?? "")?.[1] ?? "";
        const files = driveFiles.filter((f) => f.parent === inFolder && (driveMeta.get(f.id)?.createdTime ?? "") >= since);
        return answer(200, { files: files.map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.size), createdTime: driveMeta.get(f.id)?.createdTime, webViewLink: `https://drive.google.com/file/d/${f.id}/view` })) });
      }
      if (path === "/drive/v3/files") {
        const key = /value='([^']+)'/.exec(url.searchParams.get("q") ?? "")?.[1];
        return answer(200, { files: [...docFiles].filter(([, f]) => f.editors.has(caller.email) && f.appProperties.daloyKey === key).map(([id, f]) => ({ id, name: f.name })) });
      }
      if (docsCopy) {
        const t = docFiles.get(docsCopy);
        if (!t || !t.editors.has(caller.email)) return googleError(res, 404, "NOT_FOUND", `File not found: ${docsCopy}.`);
        const meta = JSON.parse(raw || "{}") as { name?: string; parents?: string[]; appProperties?: Record<string, string> };
        const folder = driveFolders.get(meta.parents?.[0] ?? "");
        if (!folder || !folder.editors.has(caller.email)) return googleError(res, 404, "NOT_FOUND", "File not found.");
        const id = `docscopy${String(++seq).padStart(10, "0")}`;
        docFiles.set(id, { name: meta.name ?? t.name, text: t.text, editors: new Set([caller.email]), parents: meta.parents!, appProperties: meta.appProperties ?? {}, template: false });
        return answer(200, { id, name: meta.name ?? t.name });
      }
      const f = docFiles.get(docsBatch!);
      if (!f || !f.editors.has(caller.email)) return googleError(res, 404, "NOT_FOUND", "Requested entity was not found.");
      const replies = (JSON.parse(raw || "{}") as { requests?: { replaceAllText: { containsText: { text: string }; replaceText: string } }[] }).requests?.map((r) => {
        const n = f.text.split(r.replaceAllText.containsText.text).length - 1;
        f.text = f.text.split(r.replaceAllText.containsText.text).join(r.replaceAllText.replaceText);
        return { replaceAllText: n ? { occurrencesChanged: n } : {} };
      });
      return answer(200, { documentId: docsBatch, replies });
    }

    // Teams Workflows, "When a Teams webhook request is received": 202 for a known flow, 404 once it is deleted.
    const flow = /^\/teams\/workflows\/([\w-]+)$/.exec(path)?.[1];
    if (flow) {
      if (!teams.flows.has(flow)) return json(res, 404, { error: { code: "WorkflowNotFound", message: `The workflow ${flow} could not be found.` } });
      const card = JSON.parse(raw) as { attachments?: { content?: { body?: { text?: string }[] } }[] };
      const text = card.attachments?.[0]?.content?.body?.map((b) => b.text ?? "").join("\n");
      if (!text) return json(res, 400, { error: { code: "InvalidRequestContent", message: "The request content is not valid." } });
      teams.posts.push({ flow, text });
      if (behaviour === "hang-after") return void hanging.add(res);
      res.writeHead(202).end();
      return;
    }

    // Google OAuth token endpoint (JWT bearer grant).
    if (path === "/token") {
      const form = new URLSearchParams(raw);
      const email = form.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer" ? verifyJwt(form.get("assertion") ?? "") : null;
      if (!email) return json(res, 400, { error: "invalid_grant", error_description: "Invalid JWT Signature." });
      const token = `ya29.fake-${++seq}`;
      tokens.set(token, email);
      return json(res, 200, { access_token: token, expires_in: 3599, token_type: "Bearer" });
    }

    // Google Drive API v3: read a folder, and multipart/related upload into one.
    const driveGet = /^\/drive\/v3\/files\/([^/]+)$/.exec(path)?.[1];
    if (driveGet || path === "/upload/drive/v3/files" || (path === "/drive/v3/files" && req.method === "POST")) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Invalid Credentials");
      const email = caller.email;
      if (path === "/drive/v3/files") {
        const meta = JSON.parse(raw) as { name?: string; mimeType?: string };
        if (meta.mimeType !== "application/vnd.google-apps.folder") return googleError(res, 400, "INVALID_ARGUMENT", "Only folders here.");
        const id = `drivefolder${String(++seq).padStart(8, "0")}`;
        driveFolders.set(id, { name: meta.name ?? "Untitled folder", editors: new Set([email]), sharedDriveId: null });
        return answer(200, { id, name: meta.name });
      }
      const driveError = (code: number, reason: string, message: string) => json(res, code, { error: { code, message, errors: [{ reason, message }] } });
      const stored = driveGet ? driveMeta.get(driveGet) : undefined;
      if (stored && url.searchParams.get("alt") === "media") {
        const f = driveFiles.find((x) => x.id === driveGet)!;
        if (!driveFolders.get(f.parent)?.editors.has(email)) return googleError(res, 404, "NOT_FOUND", `File not found: ${driveGet}.`);
        res.writeHead(200, { "content-type": f.mimeType, "content-length": String(stored.data.length) }).end(stored.data);
        return;
      }
      if (driveGet && docFiles.has(driveGet)) {
        const d = docFiles.get(driveGet)!;
        if (!d.editors.has(email)) return googleError(res, 404, "NOT_FOUND", `File not found: ${driveGet}.`);
        return answer(200, { id: driveGet, name: d.name, mimeType: "application/vnd.google-apps.document" });
      }
      if (driveGet) {
        const f = driveFolders.get(driveGet);
        if (!f || !f.editors.has(email)) return googleError(res, 404, "NOT_FOUND", `File not found: ${driveGet}.`);
        return answer(200, { id: driveGet, name: f.name, mimeType: "application/vnd.google-apps.folder", ...(f.sharedDriveId ? { driveId: f.sharedDriveId } : {}), capabilities: { canAddChildren: true } });
      }
      const boundary = /boundary=([^;]+)/.exec(String(req.headers["content-type"] ?? ""))?.[1];
      if (!boundary || url.searchParams.get("uploadType") !== "multipart") return googleError(res, 400, "INVALID_ARGUMENT", "Bad multipart request.");
      const delim = Buffer.from(`--${boundary}`);
      const crlf2 = Buffer.from("\r\n\r\n");
      const start1 = bytes.indexOf(delim);
      const head1 = bytes.indexOf(crlf2, start1);
      const next = bytes.indexOf(Buffer.from(`\r\n--${boundary}`), head1);
      const head2 = bytes.indexOf(crlf2, next);
      const end = bytes.lastIndexOf(Buffer.from(`\r\n--${boundary}--`));
      if (start1 < 0 || head1 < 0 || next < 0 || head2 < 0 || end < head2) return googleError(res, 400, "INVALID_ARGUMENT", "Bad multipart request.");
      const meta = JSON.parse(bytes.subarray(head1 + 4, next).toString("utf8")) as { name?: string; parents?: string[]; mimeType?: string };
      const data = bytes.subarray(head2 + 4, end);
      const folder = driveFolders.get(meta.parents?.[0] ?? "");
      if (!folder || !folder.editors.has(email)) return googleError(res, 404, "NOT_FOUND", "File not found.");
      if (!folder.sharedDriveId && !caller.oauth) return driveError(403, "storageQuotaExceeded", "Service Accounts do not have storage quota. Leverage shared drives instead.");
      const id = `drivefile${String(++seq).padStart(8, "0")}`;
      driveFiles.push({ id, name: meta.name ?? "", parent: meta.parents![0]!, mimeType: meta.mimeType ?? "", size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
      driveMeta.set(id, { createdTime: new Date().toISOString(), data: Buffer.from(data) });
      return answer(200, { id, name: meta.name });
    }

    // Google Calendar API v3: events list, insert (with a client-chosen id), patch and delete.
    // calendars.insert: a Google sign-in makes a calendar it may then use (calendar.app.created).
    if (path === "/calendar/v3/calendars" && req.method === "POST") {
      const caller = googleCaller(req);
      if (!caller?.oauth) return googleError(res, caller ? 403 : 401, caller ? "PERMISSION_DENIED" : "UNAUTHENTICATED", "Only a Google sign-in makes calendars here.");
      const id = `daloycal${String(++seq).padStart(6, "0")}@group.calendar.google.com`;
      const title = (JSON.parse(raw || "{}") as { summary?: string }).summary ?? "";
      calendars.set(id, { title, editors: new Set([caller.email]), events: new Map(), createdBy: caller.email });
      return answer(200, { id, summary: title });
    }
    const calPath = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path);
    if (calPath) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Invalid Credentials");
      const email = caller.email;
      const cal = calendars.get(calPath[1]!);
      if (!cal || !cal.editors.has(email) || (caller.oauth && cal.createdBy !== email)) return googleError(res, 404, "NOT_FOUND", "Not Found");
      const eventId = calPath[2];
      const sent = raw ? (JSON.parse(raw) as Partial<CalendarEvent>) : {};
      if (!eventId && req.method === "GET") {
        const updatedMin = url.searchParams.get("updatedMin") ?? "";
        return answer(200, { summary: cal.title, items: [...cal.events.values()].filter((e) => e.status === "confirmed" && (!updatedMin || (e.updated ?? e.created ?? "") >= updatedMin)) });
      }
      if (!eventId && req.method === "POST") {
        if (!sent.id || !/^[a-v0-9]{5,1024}$/.test(sent.id)) return googleError(res, 400, "INVALID_ARGUMENT", "Invalid resource id value.");
        if (cal.events.has(sent.id)) return googleError(res, 409, "ALREADY_EXISTS", "The requested identifier already exists.");
        const at = new Date().toISOString();
        const event: CalendarEvent = { ...sent, id: sent.id, status: "confirmed", created: at, updated: at };
        cal.events.set(sent.id, event);
        return answer(200, event);
      }
      const event = cal.events.get(eventId ?? "");
      if (req.method === "PATCH") {
        if (!event) return googleError(res, 404, "NOT_FOUND", "Not Found");
        Object.assign(event, sent, { id: event.id, updated: new Date().toISOString() });
        return answer(200, event);
      }
      if (req.method === "DELETE") {
        if (!event) return googleError(res, 404, "NOT_FOUND", "Not Found");
        if (event.status === "cancelled") return googleError(res, 410, "GONE", "Resource has been deleted");
        event.status = "cancelled";
        return answer(204, {});
      }
    }

    // Google Sheets API v4: batchUpdate (developer metadata and appendCells) and reading one metadata entry by id.
    const batchPath = /^\/v4\/spreadsheets\/([^/:]+):batchUpdate$/.exec(path);
    const metaPath = /^\/v4\/spreadsheets\/([^/]+)\/developerMetadata\/(\d+)$/.exec(path);
    if (batchPath || metaPath) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const sheet = sheets.get((batchPath ?? metaPath)![1]!);
      if (!sheet || (caller.oauth && !sheet.editors.has(caller.email))) return googleError(res, 404, "NOT_FOUND", "Requested entity was not found.");
      if (!sheet.editors.has(caller.email)) return googleError(res, 403, "PERMISSION_DENIED", "The caller does not have permission");
      if (metaPath) {
        const meta = sheet.metadata.get(Number(metaPath[2]));
        return meta ? answer(200, meta) : googleError(res, 404, "NOT_FOUND", `No developer metadata with ID: ${metaPath[2]}`);
      }
      const tabOf = (sheetId: number) => [...sheet.tabs.keys()][sheetId - 1];
      // Validate everything first, then apply: one failing request leaves the spreadsheet untouched.
      type BatchRequest = {
        createDeveloperMetadata?: { developerMetadata: SheetMeta };
        addSheet?: { properties: { title: string } };
        updateCells?: {
          rows: { values: { userEnteredValue?: { stringValue?: string } }[] }[];
          range: { sheetId: number; startRowIndex?: number; startColumnIndex?: number };
        };
        updateSheetProperties?: { properties: { sheetId: number } };
        autoResizeDimensions?: { dimensions: { sheetId: number } };
        appendCells?: { sheetId: number; rows: { values: { userEnteredValue: { stringValue: string } }[] }[] };
        deleteDeveloperMetadata?: { dataFilter: { developerMetadataLookup: { metadataId?: number; metadataKey?: string; metadataValue?: string } } };
      };
      const { requests } = JSON.parse(raw) as { requests: BatchRequest[] };
      const created = new Set<number>();
      const pendingTabs = new Map<string, number>();
      let nextTabId = sheet.tabs.size + 1;
      for (const r of requests) {
        if (r.addSheet) {
          const title = r.addSheet.properties.title;
          if (sheet.tabs.has(title) || pendingTabs.has(title)) return googleError(res, 400, "INVALID_ARGUMENT", `A sheet with the name "${title}" already exists.`);
          pendingTabs.set(title, nextTabId++);
        }
        const m = r.createDeveloperMetadata?.developerMetadata;
        if (m && (sheet.metadata.has(m.metadataId) || created.has(m.metadataId))) return googleError(res, 400, "INVALID_ARGUMENT", `Invalid requests[0].createDeveloperMetadata: Developer metadata with ID ${m.metadataId} already exists.`);
        if (m && !tabOf(m.location.sheetId)) return googleError(res, 400, "INVALID_ARGUMENT", "No grid with id");
        if (m) created.add(m.metadataId);
        if (r.updateCells && !tabOf(r.updateCells.range.sheetId)) return googleError(res, 400, "INVALID_ARGUMENT", "No grid with id");
        if (r.appendCells && !tabOf(r.appendCells.sheetId)) return googleError(res, 400, "INVALID_ARGUMENT", "No grid with id");
      }
      const replies: Record<string, unknown>[] = [];
      for (const r of requests) {
        if (r.addSheet) {
          const title = r.addSheet.properties.title;
          sheet.tabs.set(title, []);
          replies.push({ addSheet: { properties: { sheetId: sheet.tabs.size, title } } });
          continue;
        }
        if (r.createDeveloperMetadata) sheet.metadata.set(r.createDeveloperMetadata.developerMetadata.metadataId, r.createDeveloperMetadata.developerMetadata);
        if (r.updateCells) {
          const rows = sheet.tabs.get(tabOf(r.updateCells.range.sheetId)!)!;
          const startRow = r.updateCells.range.startRowIndex ?? 0;
          r.updateCells.rows.forEach((row, offset) => {
            const idx = startRow + offset;
            while (rows.length <= idx) rows.push([]);
            rows[idx] = row.values.map((v) => v.userEnteredValue?.stringValue ?? "");
          });
        }
        if (r.appendCells) sheet.tabs.get(tabOf(r.appendCells.sheetId)!)!.push(...r.appendCells.rows.map((row) => row.values.map((v) => v.userEnteredValue.stringValue)));
        if (r.deleteDeveloperMetadata) {
          // Like Google, a lookup matches only metadata that agrees with every field it names.
          const q = r.deleteDeveloperMetadata.dataFilter.developerMetadataLookup;
          for (const [id, m] of sheet.metadata) {
            if ((q.metadataId === undefined || q.metadataId === id) && (q.metadataKey === undefined || q.metadataKey === m.metadataKey) && (q.metadataValue === undefined || q.metadataValue === m.metadataValue)) sheet.metadata.delete(id);
          }
        }
        replies.push({});
      }
      return answer(200, { replies });
    }

    // Google Sheets API v4.
    // spreadsheets.create: a new spreadsheet with one tab, owned by the caller.
    if (path === "/v4/spreadsheets" && req.method === "POST") {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const title = (JSON.parse(raw) as { properties?: { title?: string } }).properties?.title ?? "Untitled spreadsheet";
      const id = `created-sheet-${String(++seq).padStart(8, "0")}`;
      sheets.set(id, { title, tabs: new Map([["Sheet1", [] as string[][]]]), editors: new Set([caller.email]), metadata: new Map<number, SheetMeta>() });
      return answer(200, { spreadsheetId: id, properties: { title }, sheets: [{ properties: { sheetId: 1, title: "Sheet1" } }] });
    }

    const sheetPath = /^\/v4\/spreadsheets\/([^/]+)(?:\/values\/(.+?)(:append)?)?$/.exec(path);
    if (sheetPath) {
      const caller = googleCaller(req);
      if (!caller) return googleError(res, 401, "UNAUTHENTICATED", "Request had invalid authentication credentials.");
      const sheet = sheets.get(sheetPath[1]!);
      if (!sheet || (caller.oauth && !sheet.editors.has(caller.email))) return googleError(res, 404, "NOT_FOUND", "Requested entity was not found.");
      if (!sheet.editors.has(caller.email)) return googleError(res, 403, "PERMISSION_DENIED", "The caller does not have permission");
      if (!sheetPath[2]) return answer(200, { properties: { title: sheet.title }, sheets: [...sheet.tabs.keys()].map((title, i) => ({ properties: { title, sheetId: i + 1 } })) });
      const tabName = /^'?(.*?)'?!/.exec(sheetPath[2])?.[1]?.replaceAll("''", "'") ?? "";
      const tab = sheet.tabs.get(tabName);
      if (!tab) return googleError(res, 400, "INVALID_ARGUMENT", `Unable to parse range: ${sheetPath[2]}`);
      if (sheetPath[3]) {
        if (url.searchParams.get("valueInputOption") !== "RAW") return googleError(res, 400, "INVALID_ARGUMENT", "expected RAW");
        const { values } = JSON.parse(raw) as { values: string[][] };
        tab.push(...values);
        return answer(200, { updates: { updatedRange: `'${tabName}'!A${tab.length}:${String.fromCharCode(64 + values[0]!.length)}${tab.length}`, updatedRows: 1 } });
      }
      return answer(200, { values: tab });
    }

    // UniSMS REST API (POST /api/sms): HTTP Basic Auth with "<secretKey>:", JSON body { recipient, content, sender_id, metadata }.
    // Placed before Slack's /api/<method> wildcard so /api/sms routes here.
    if (path === "/api/sms" && req.method === "POST") {
      const m = /^Basic (.+)$/.exec(req.headers.authorization ?? "");
      const decoded = m ? Buffer.from(m[1]!, "base64").toString("utf8") : "";
      const [keyOnly, pass] = decoded.split(":");
      if (unisms.revoked || !unisms.secretKey || keyOnly !== unisms.secretKey || pass !== "") {
        return json(res, 401, { error: "unauthorized" });
      }
      const b = JSON.parse(raw || "{}") as { recipient?: string; content?: string; sender_id?: string; metadata?: Record<string, unknown> };
      if (!b.recipient || !b.content) return json(res, 400, { error: "invalid_request", message: "recipient and content are required" });
      const id = `sms-${++seq}`;
      const senderId = b.sender_id ?? "Unisoft";
      unisms.messages.push({ id, recipient: b.recipient, content: b.content, senderId, ...(b.metadata ? { metadata: b.metadata } : {}) });
      return answer(200, { success: true, id, recipient: b.recipient, sender_id: senderId, status: "queued" });
    }

    // Slack Web API: always HTTP 200 with ok false and an error code, except rate limits.
    const slackMethod = /^\/api\/([\w.]+)$/.exec(path)?.[1];
    if (slackMethod === "oauth.v2.access") {
      // The install's code exchange: HTTP 200 with ok false for a bad code or client, a "bot" token otherwise (see the "v2" app).
      const app = oauth.v2!;
      const form = new URLSearchParams(raw);
      app.tokenCalls++;
      const c = app.codes.get(form.get("code") ?? "");
      app.codes.delete(form.get("code") ?? "");
      if (form.get("client_id") !== app.clientId || form.get("client_secret") !== app.clientSecret) return json(res, 200, { ok: false, error: "invalid_client_id" });
      if (!c || c.redirectUri !== form.get("redirect_uri")) return json(res, 200, { ok: false, error: "invalid_code" });
      const access = `xoxb-fake-install-${++seq}-${seq}abcdef`;
      slack.installs.set(access, { teamId: c.user.id, team: c.user.email });
      return answer(200, { ok: true, access_token: access, token_type: "bot", scope: c.scope.split(/[\s,]+/).filter(Boolean).join(","), bot_user_id: "U0BOT", app_id: "A0FAKE", team: { id: c.user.id, name: c.user.email }, authed_user: { id: "U0INSTALLER" } });
    }
    if (slackMethod === "auth.revoke") {
      // The token comes as a form field (what kymavo sends) or as the bearer. app.revokeStatus other than 200 makes it answer ok false.
      const form = new URLSearchParams(raw);
      const token = form.get("token") ?? (req.headers.authorization ?? "").replace(/^Bearer /, "");
      if (oauth.v2!.revokeStatus !== 200 || !slack.installs.has(token)) return json(res, 200, { ok: false, error: "invalid_auth" });
      slack.installs.delete(token);
      slack.revokedInstalls.push(token);
      return answer(200, { ok: true, revoked: true });
    }
    if (slackMethod) {
      const form = new URLSearchParams(raw);
      const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const install = slack.installs.get(token);
      if (!install && (!slack.token || token !== slack.token)) return json(res, 200, { ok: false, error: "invalid_auth" });
      if (slack.revoked) return json(res, 200, { ok: false, error: "token_revoked" });
      if (slackMethod === "auth.test") return json(res, 200, { ok: true, team: install?.team ?? slack.team, user: "daloy", team_id: install?.teamId ?? "T0FAKE" });
      if (slackMethod === "conversations.list") return json(res, 200, { ok: true, channels: slack.channels });
      if (slackMethod === "chat.postMessage") {
        const channel = slack.channels.find((c) => c.id === form.get("channel"));
        if (!channel) return json(res, 200, { ok: false, error: "channel_not_found" });
        if (!channel.is_member) return json(res, 200, { ok: false, error: "not_in_channel" });
        const ts = `1700000000.${String(++seq).padStart(6, "0")}`;
        slack.messages.push({ channel: channel.id, text: form.get("text") ?? "", ts });
        return answer(200, { ok: true, channel: channel.id, ts });
      }
      return json(res, 200, { ok: false, error: "unknown_method" });
    }
    // PayMongo expire (R3): 400 for a session with a payment in progress, like the real Expire API.
    const expire = /^\/v1\/checkout_sessions\/([^/]+)\/expire$/.exec(path);
    if (expire) {
      const [user] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":");
      if (!user?.startsWith("sk_test_")) return json(res, 401, { errors: [{ code: "authentication_error", detail: "Invalid authentication credentials" }] });
      const s = paymongo.sessions.find((x) => x.id === expire[1]);
      if (!s) return json(res, 404, { errors: [{ code: "resource_not_found", detail: "No such checkout session" }] });
      if (paymongo.busy.has(s.id) || s.status === "expired") return json(res, 400, { errors: [{ code: "parameter_invalid", detail: "The checkout session cannot be expired." }] });
      s.status = "expired";
      return answer(200, { data: { id: s.id, type: "checkout_session", attributes: { status: "expired", livemode: false } } });
    }
    // PayMongo: Basic auth with a test secret key. A repeated Idempotency-Key gets the stored answer, not a second session.
    if (path === "/v1/checkout_sessions" || path === "/v1/webhooks") {
      const [user] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":");
      if (!user?.startsWith("sk_test_")) return json(res, 401, { errors: [{ code: "authentication_error", detail: "Invalid authentication credentials" }] });
      if (path === "/v1/webhooks") return json(res, 200, { data: [] });
      const key = String(req.headers["idempotency-key"] ?? "");
      if (key && paymongo.keys.has(key)) return json(res, 200, paymongo.keys.get(key));
      const { line_items } = (JSON.parse(raw) as { data: { attributes: { line_items: { amount: number }[] } } }).data.attributes;
      const id = `cs_e2e_${++seq}`;
      const response = { data: { id, type: "checkout_session", attributes: { checkout_url: `https://checkout.paymongo.test/${id}`, livemode: false, status: "active", line_items } } };
      paymongo.sessions.push({ id, amount: line_items[0]!.amount });
      if (key) paymongo.keys.set(key, response);
      return answer(200, response);
    }
    // Telegram Bot API: the token is in the path, answers are { ok, result } or { ok: false, description } with a matching HTTP status.
    const tgFile = /^\/file\/bot([^/]+)\/(.+)$/.exec(path);
    if (tgFile) {
      if (telegram.fileDown) return json(res, 502, {});
      const f = [...telegram.files.values()].find((x) => tgFile[1] === telegram.token && x.path === tgFile[2]);
      if (!f) return json(res, 404, {});
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return void res.end(f.data);
    }
    const tg = /^\/bot([^/]+)\/(\w+)$/.exec(path);
    if (tg) {
      const body = raw ? (JSON.parse(raw) as { chat_id?: string; text?: string; url?: string; secret_token?: string; file_id?: string }) : {};
      if (!telegram.token || tg[1] !== telegram.token || telegram.revoked) return json(res, 401, { ok: false, error_code: 401, description: "Unauthorized" });
      if (tg[2] === "getMe") return json(res, 200, { ok: true, result: { id: 123456789, is_bot: true, username: telegram.bot } });
      if (tg[2] === "setWebhook") {
        if (telegram.denyWebhook || !body.url?.startsWith("https://")) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: bad webhook: HTTPS url must be provided for webhook" });
        Object.assign(telegram, { webhook: true, webhookUrl: body.url, webhookSecret: body.secret_token ?? "" });
        return json(res, 200, { ok: true, result: true });
      }
      if (tg[2] === "deleteWebhook") {
        Object.assign(telegram, { webhook: false, webhookUrl: "", webhookSecret: "" });
        return json(res, 200, { ok: true, result: true });
      }
      if (tg[2] === "getFile") {
        const f = telegram.files.get(body.file_id ?? "");
        if (!f) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: invalid file_id" });
        return json(res, 200, { ok: true, result: { file_id: body.file_id, file_path: f.path, ...(f.hideSize ? {} : { file_size: f.data.length }) } });
      }
      // getUpdates (P7): what the bot recently saw. A set webhook makes it answer 409 like the real Bot API.
      if (tg[2] === "getUpdates") return telegram.webhook ? json(res, 409, { ok: false, error_code: 409, description: "Conflict: can't use getUpdates method while webhook is active" }) : json(res, 200, { ok: true, result: telegram.updates });
      const chat = telegram.chats.find((c) => String(c.id) === body.chat_id);
      if (!chat) return json(res, 400, { ok: false, error_code: 400, description: "Bad Request: chat not found" });
      if (tg[2] === "getChat") return json(res, 200, { ok: true, result: { id: chat.id, title: chat.title, type: "group" } });
      if (tg[2] === "sendMessage") {
        const id = ++seq;
        telegram.messages.push({ chat: String(chat.id), text: body.text ?? "", id });
        return answer(200, { ok: true, result: { message_id: id, chat: { id: chat.id } } });
      }
      return json(res, 404, { ok: false, error_code: 404, description: "Not Found" });
    }
    // Airtable: a personal access token or an OAuth access token, 401 for a bad one, 404 for another base or table. Each added record gets an id.
    if (path.startsWith("/v0/")) {
      const airtableUser = oauthWho("airtable", req);
      if (airtable.revoked || !(airtableUser || (airtable.token && req.headers.authorization === `Bearer ${airtable.token}`))) return json(res, 401, { error: { type: "AUTHENTICATION_REQUIRED" } });
      if (path === "/v0/meta/whoami") return json(res, 200, { id: airtableUser?.id ?? "usrPAT", scopes: [] });
      if (path === "/v0/meta/bases") return json(res, 200, { bases: airtable.bases.map((b) => ({ id: b.id, name: b.name, permissionLevel: b.permissionLevel })) });
      const tables = /^\/v0\/meta\/bases\/([^/]+)\/tables$/.exec(path);
      if (tables) {
        const b = airtable.bases.find((x) => x.id === tables[1]);
        return b ? json(res, 200, { tables: b.tables.map((t) => ({ id: t.id, name: t.name, fields: [] })) }) : json(res, 404, { error: { type: "NOT_FOUND" } });
      }
      const at = /^\/v0\/([^/]+)\/([^/]+)$/.exec(path);
      if (at) {
        if (!airtable.bases.some((b) => b.id === at[1] && b.tables.some((t) => t.id === at[2]))) return json(res, 404, { error: { type: "TABLE_NOT_FOUND" } });
        if (req.method === "GET") {
          const matching = airtable.records
            .filter((r) => (r.baseId === undefined || r.baseId === at[1]) && (r.tableId === undefined || r.tableId === at[2]))
            .map((r) => ({ id: r.id, createdTime: r.createdTime ?? "2026-11-24T00:00:00.000Z", fields: r.fields }));
          const maxRecords = Number(url.searchParams.get("maxRecords") ?? 0);
          const pageSize = Number(url.searchParams.get("pageSize") ?? 100);
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const capped = maxRecords > 0 ? matching.slice(0, maxRecords) : matching;
          const slice = capped.slice(offset, offset + pageSize);
          const next = offset + pageSize < capped.length ? String(offset + pageSize) : undefined;
          return json(res, 200, { records: slice, ...(next ? { offset: next } : {}) });
        }
        const fields = (JSON.parse(raw) as { fields?: Record<string, unknown> }).fields ?? {};
        const id = `rec${String(++seq).padStart(14, "0")}`;
        const createdTime = new Date().toISOString();
        airtable.records.push({ id, baseId: at[1], tableId: at[2], createdTime, fields });
        return answer(200, { id, fields, createdTime });
      }
    }
    // Notion: a bearer token (internal secret or OAuth access token) and a Notion-Version header. A page needs the database's title property.
    if (path.startsWith("/v1/")) {
      const notionUser = oauthWho("notion", req);
      if (notion.revoked || !(notionUser || (notion.token && req.headers.authorization === `Bearer ${notion.token}`))) return json(res, 401, { object: "error", code: "unauthorized" });
      if (!req.headers["notion-version"]) return json(res, 400, { object: "error", code: "missing_version" });
      const databases = [{ id: notion.database, title: notion.title, titleProperty: notion.titleProperty }, ...notion.more];
      const known = (id: string | undefined) => databases.find((d) => d.id === (id ?? "").replace(/-/g, "").toLowerCase());
      const notionExtraProps = new Map<string, Record<string, { type: string }>>();
      const properties = (d: (typeof databases)[number]) => ({ [d.titleProperty]: { type: "title" }, Notes: { type: "rich_text" }, ...(notionExtraProps.get(d.id) ?? {}) });
      if (req.method === "GET" && path === "/v1/users/me") return json(res, 200, { object: "user", id: notionUser?.id ?? "notion-static-bot", type: "bot", name: "kymavo", bot: { workspace_name: notion.workspace } });
      if (req.method === "POST" && path === "/v1/search") {
        // Like Notion, a database filter returns databases only; without it pages come back too.
        const q = JSON.parse(raw || "{}") as { filter?: { value?: string }; page_size?: number; start_cursor?: string };
        const all = [...databases.map((d) => ({ object: "database", id: dashed(d.id), title: [{ plain_text: d.title }], properties: properties(d) })), ...(q.filter?.value === "database" ? [] : [{ object: "page", id: dashed("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") }])];
        const size = q.page_size ?? 100;
        const from = Number(q.start_cursor ?? 0);
        const next = from + size;
        return json(res, 200, { object: "list", results: all.slice(from, next), has_more: next < all.length, next_cursor: next < all.length ? String(next) : null });
      }
      const queryDb = /^\/v1\/databases\/([^/]+)\/query$/.exec(path);
      if (req.method === "POST" && queryDb) {
        const d = known(queryDb[1]);
        if (!d) return json(res, 404, { object: "error", code: "object_not_found" });
        const q = JSON.parse(raw || "{}") as { page_size?: number; start_cursor?: string; sorts?: { timestamp?: string; direction?: string }[] };
        const matching = notion.pages
          .filter((p) => !p.databaseId || p.databaseId.replace(/-/g, "").toLowerCase() === d.id)
          .map((p) => ({
            object: "page",
            id: p.id,
            created_time: p.createdTime ?? "2026-11-24T00:00:00.000Z",
            last_edited_time: p.lastEditedTime ?? p.createdTime ?? "2026-11-24T00:00:00.000Z",
            url: p.url ?? `https://www.notion.so/${p.id}`,
            properties: p.properties,
          }));
        const sort = q.sorts?.[0];
        if (sort?.timestamp === "created_time" || sort?.timestamp === "last_edited_time") {
          const field = sort.timestamp;
          const dir = sort.direction === "ascending" ? 1 : -1;
          matching.sort((a, b) => (Date.parse(a[field]) - Date.parse(b[field])) * dir);
        }
        const size = q.page_size ?? 100;
        const from = Number(q.start_cursor ?? 0);
        const next = from + size;
        return json(res, 200, { object: "list", results: matching.slice(from, next), has_more: next < matching.length, next_cursor: next < matching.length ? String(next) : null });
      }
      const one = /^\/v1\/databases\/([^/]+)$/.exec(path);
      if (req.method === "GET" && one) {
        const d = known(one[1]);
        return d ? json(res, 200, { object: "database", id: d.id, title: [{ plain_text: d.title }], properties: properties(d) }) : json(res, 404, { object: "error", code: "object_not_found" });
      }
      if (req.method === "PATCH" && one) {
        const d = known(one[1]);
        if (!d) return json(res, 404, { object: "error", code: "object_not_found" });
        const body = JSON.parse(raw || "{}") as { properties?: Record<string, Record<string, unknown>> };
        const added = Object.fromEntries(
          Object.entries(body.properties ?? {}).map(([k, v]) => [k, { type: Object.keys(v)[0] ?? "rich_text" }]),
        );
        notionExtraProps.set(d.id, { ...(notionExtraProps.get(d.id) ?? {}), ...added });
        return json(res, 200, { object: "database", id: d.id, title: [{ plain_text: d.title }], properties: properties(d) });
      }
      if (req.method === "POST" && path === "/v1/pages") {
        const page = JSON.parse(raw) as { parent?: { database_id?: string }; properties?: Record<string, { title?: unknown }> };
        const d = known(page.parent?.database_id);
        if (!d) return json(res, 404, { object: "error", code: "object_not_found" });
        if (!page.properties?.[d.titleProperty]?.title) return json(res, 400, { object: "error", code: "validation_error" });
        const id = `page-${++seq}`;
        const nowIso = new Date().toISOString();
        notion.pages.push({ id, databaseId: d.id, createdTime: nowIso, lastEditedTime: nowIso, url: `https://www.notion.so/${id}`, properties: page.properties });
        return answer(200, { object: "page", id });
      }
      return json(res, 404, { object: "error", code: "object_not_found" });
    }
    // Trello: key and token in the query string, or an OAuth 2.0 access token as a bearer header. Answers are plain text on errors, like the real API.
    if (path.startsWith("/1/")) {
      const q = url.searchParams;
      const trelloUser = oauthWho("trello", req);
      const pasted = trello.token && q.get("key") === trello.key && q.get("token") === trello.token;
      if (trello.revoked || !(trelloUser || pasted)) return res.writeHead(401, { "content-type": "text/plain" }).end("invalid token");
      const lists = trello.boards.flatMap((b) => b.lists.map((l) => ({ ...l, board: b })));
      const open = (l: { closed: boolean }) => q.get("filter") !== "open" || !l.closed;
      if (path === "/1/members/me") return json(res, 200, { id: trelloUser?.id ?? "static-member", username: trello.username });
      if (path === "/1/members/me/boards") return json(res, 200, trello.boards.map((b) => ({ id: b.id, name: b.name })));
      const boardLists = /^\/1\/boards\/([^/]+)\/lists$/.exec(path);
      if (boardLists) {
        const b = trello.boards.find((x) => x.id === boardLists[1]);
        return b ? json(res, 200, b.lists.filter(open).map((l) => ({ id: l.id, name: l.name }))) : res.writeHead(404, { "content-type": "text/plain" }).end("The requested resource was not found.");
      }
      const listCards = /^\/1\/lists\/([^/]+)\/cards$/.exec(path);
      if (listCards) {
        const l = lists.find((x) => x.id === listCards[1]);
        if (!l) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
        return json(res, 200, trello.cards.filter((c) => (c.idList ?? trello.list) === l.id).map((c) => ({ ...c, idList: c.idList ?? l.id })));
      }
      const listActions = /^\/1\/lists\/([^/]+)\/actions$/.exec(path);
      if (listActions) {
        const l = lists.find((x) => x.id === listActions[1]);
        if (!l) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
        const filter = q.get("filter") ?? "";
        const limit = Number(q.get("limit") ?? 50);
        const filtered = trello.actions
          .filter((a) => {
            if (filter === "createCard") return a.type === "createCard" && a.data.list?.id === l.id;
            if (filter === "updateCard:idList") return a.type === "updateCard" && a.data.listAfter?.id === l.id;
            return a.data.list?.id === l.id || a.data.listAfter?.id === l.id;
          })
          .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
          .slice(0, limit);
        return json(res, 200, filtered);
      }
      const list = /^\/1\/lists\/([^/]+)$/.exec(path);
      if (list) {
        const l = lists.find((x) => x.id === list[1]);
        return l ? json(res, 200, { id: l.id, name: l.name, idBoard: l.board.id }) : res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      }
      if (path === "/1/lists" && req.method === "POST") {
        const body = JSON.parse(raw || "{}") as { name?: string; idBoard?: string };
        const board = trello.boards.find((b) => b.id === body.idBoard);
        if (!board || !body.name) return res.writeHead(400, { "content-type": "text/plain" }).end("invalid board or name");
        const id = `list${++seq}`;
        board.lists.push({ id, name: body.name, closed: false });
        return answer(200, { id, name: body.name, idBoard: board.id });
      }
      if (path === "/1/cards" && req.method === "POST") {
        const c = JSON.parse(raw) as { idList?: string; name?: string; desc?: string };
        const foundList = lists.find((l) => l.id === c.idList);
        if (!foundList) return res.writeHead(400, { "content-type": "text/plain" }).end("invalid value for idList");
        const id = `card${++seq}`;
        const nowIso = new Date().toISOString();
        trello.cards.push({ id, idList: foundList.id, name: c.name ?? "", desc: c.desc ?? "", dateLastActivity: nowIso, url: `https://trello.com/c/${id}`, shortUrl: `https://trello.com/c/${id}` });
        trello.actions.push({
          id: `act${++seq}`,
          type: "createCard",
          date: nowIso,
          data: { card: { id, name: c.name ?? "" }, list: { id: foundList.id, name: foundList.name }, board: { id: foundList.board.id, name: foundList.board.name } },
        });
        return answer(200, { id, name: c.name });
      }
      return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
    }
    // WhatsApp Cloud API v21.0 (C10 / N25): phone verification, media lookup, and service/template messages.
    if (path === `/v21.0/${whatsapp.phoneNumberId}` || path === `/v21.0/${whatsapp.phoneNumberId}/messages`) {
      if (whatsapp.revoked || !whatsapp.token || req.headers.authorization !== `Bearer ${whatsapp.token}`) {
        return json(res, 401, { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } });
      }
      if (req.method === "GET" && path === `/v21.0/${whatsapp.phoneNumberId}`) {
        return json(res, 200, { id: whatsapp.phoneNumberId, display_phone_number: whatsapp.displayPhone, verified_name: whatsapp.verifiedName });
      }
      if (req.method === "POST" && path === `/v21.0/${whatsapp.phoneNumberId}/messages`) {
        const w = JSON.parse(raw || "{}") as {
          to?: string;
          type?: string;
          text?: { body?: string };
          interactive?: { body?: { text?: string } };
          template?: { name: string; language?: { code?: string }; components?: unknown[] };
        };
        if (!w.to) return json(res, 400, { error: { message: "Missing recipient", code: 100 } });
        const messageId = `wamid.fake_${++seq}`;
        whatsapp.messages.push({
          to: w.to,
          type: w.type ?? "text",
          ...(w.text?.body !== undefined ? { text: w.text.body } : {}),
          ...(w.interactive ? { interactive: w.interactive } : {}),
          ...(w.template ? { template: w.template } : {}),
          messageId,
        });
        return answer(200, { messaging_product: "whatsapp", contacts: [{ input: w.to, wa_id: w.to }], messages: [{ id: messageId }] });
      }
    }
    const waMediaMatch = /^\/v21\.0\/(wa-media-[^/]+)$/.exec(path);
    if (req.method === "GET" && waMediaMatch) {
      if (whatsapp.revoked || !whatsapp.token || req.headers.authorization !== `Bearer ${whatsapp.token}`) {
        return json(res, 401, { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } });
      }
      const item = whatsapp.media.get(waMediaMatch[1]!);
      if (!item) return json(res, 404, { error: { message: "Media not found", code: 100 } });
      return json(res, 200, { id: waMediaMatch[1]!, url: item.url });
    }
    // Meta Graph API v21.0 (N16): Page token verification and Send API replies.
    if (path.startsWith("/v21.0/")) {
      if (meta.revoked || !meta.token || req.headers.authorization !== `Bearer ${meta.token}`) {
        return json(res, 401, { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190 } });
      }
      if (req.method === "GET" && path === "/v21.0/me") {
        return json(res, 200, { id: meta.pageId, name: meta.pageName });
      }
      if (req.method === "POST" && path === "/v21.0/me/messages") {
        const m = JSON.parse(raw || "{}") as { recipient?: { id?: string }; messaging_type?: string; message?: { text?: string; quick_replies?: { content_type: string; title: string; payload: string }[] } };
        if (!m.recipient?.id || !m.message?.text) {
          return json(res, 400, { error: { message: "Missing recipient or text", type: "OAuthException", code: 100 } });
        }
        const messageId = `mid.fake_${++seq}`;
        meta.messages.push({ recipientId: m.recipient.id, text: m.message.text, messagingType: m.messaging_type ?? "", messageId, ...(m.message.quick_replies ? { quickReplies: m.message.quick_replies } : {}) });
        return answer(200, { recipient_id: m.recipient.id, message_id: messageId });
      }
      return json(res, 404, { error: { message: "Unsupported get request", code: 100 } });
    }
    // Shopify Admin GraphQL API.
    if (shopify.handle(req, res, path, raw)) return;
    // Fake Meta CDN for image attachment download tests.
    if (req.method === "GET" && path.startsWith("/meta-cdn/")) {
      const file = meta.cdnFiles.get(path.slice("/meta-cdn/".length));
      if (!file) return res.writeHead(404).end("not found");
      return res.writeHead(200, { "content-type": file.contentType }).end(file.data);
    }
    json(res, 404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    urls: { googleToken: `${base}/token`, sheets: base, calendar: base, drive: base, paymongo: base, shopify: base, meta: base, whatsapp: base, metaCdn: base, airtable: base, notion: base, trello: base, slack: base, telegram: base, unisms: base, microsoftLogin: `${base}/ms`, graph: `${base}/graph`, gmail: base, airtableLogin: `${base}/airtable-login`, trelloLogin: `${base}/atlassian`, teamsHosts: ["127.0.0.1"], discordHosts: ["127.0.0.1"], docs: base },
    /** The installation's OAuth clients for the record apps, as providerUrls() would read them from env (decision 0062). */
    recordClients: () => ({
      airtableClient: { clientId: oauth.airtable!.clientId, clientSecret: oauth.airtable!.clientSecret },
      notionClient: { clientId: oauth.notion!.clientId, clientSecret: oauth.notion!.clientSecret },
      trelloClient: { clientId: oauth.trello!.clientId, clientSecret: oauth.trello!.clientSecret },
    }),
    calls,
    slack,
    telegram,
    unisms,
    meta,
    whatsapp,
    shopify: shopify.state,
    airtable,
    notion,
    trello,
    microsoft,
    teams,
    discord,
    /** A Discord webhook the fake knows, and its URL (the fake serves /api/webhooks at its root, over http). */
    addDiscordWebhook: (id = "123456789012345678", token = "fake-webhook-token-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789") => {
      discord.hooks.set(id, token);
      return `${base}/api/webhooks/${id}/${token}`;
    },
    /** A Google Docs template that these Google users picked (drive.file: only they may copy it). */
    addDocsTemplate: (id: string, name: string, text: string, editors: string[]) => docFiles.set(id, { name, text, editors: new Set(editors), parents: [], appProperties: {}, template: true }),
    /** The documents kymavo copied, without the templates. */
    docsCopies: () => [...docFiles].filter(([, f]) => !f.template).map(([id, f]) => ({ id, ...f, editors: [...f.editors] })),
    gmail,
    oauth,
    /** Adds another generic OAuth app, for a provider phase or a test that needs a second one. */
    addOAuthApp: (name: string, o?: Parameters<typeof oauthApp>[1]) => (oauth[name] = oauthApp(name, o)),
    oauthUrls: (name: string) => ({ authorize: `${base}/oauth/${name}/authorize`, token: `${base}/oauth/${name}/token`, revoke: `${base}/oauth/${name}/revoke`, userinfo: `${base}/oauth/${name}/userinfo` }),
    teamsUrl: (flowId: string) => `${base}/teams/workflows/${flowId}`,
    /** Registers a service account key with Google. */
    addServiceAccount: (email: string, publicKeyPem: string) => {
      revoked.delete(email);
      keys.set(email, createPublicKey(publicKeyPem));
    },
    revokeServiceAccount: (email: string) => revoked.add(email),
    /** Makes every access token issued so far invalid, like an expired one. */
    expireTokens: () => tokens.clear(),
    addSheet: (id: string, title: string, tab: string, editors: string[]) => {
      const s = { title, tabs: new Map([[tab, [] as string[][]]]), editors: new Set(editors), metadata: new Map<number, SheetMeta>() };
      sheets.set(id, s);
      return s;
    },
    /** A spreadsheet by id, such as one kymavo created through the API. */
    sheet: (id: string) => sheets.get(id),
    /** A Drive folder by id, such as one kymavo created through the API. */
    driveFolder: (id: string) => driveFolders.get(id),
    /** A calendar by id, such as one kymavo created through the API. */
    calendar: (id: string) => calendars.get(id),
    addCalendar: (id: string, title: string, editors: string[]) => {
      const c = { title, editors: new Set(editors), events: new Map<string, CalendarEvent>() };
      calendars.set(id, c);
      return c;
    },
    addDriveFolder: (id: string, name: string, editors: string[], sharedDriveId: string | null) => {
      driveFolders.set(id, { name, editors: new Set(editors), sharedDriveId });
    },
    driveFiles,
    sheetCopies,
    /** A file someone else put in the folder, created now. Returns its id. */
    addDriveFile: (folderId: string, f: { name: string; mimeType: string; data: Buffer }) => {
      const id = `drivefile${String(++seq).padStart(8, "0")}`;
      driveFiles.push({ id, name: f.name, parent: folderId, mimeType: f.mimeType, size: f.data.length, sha256: createHash("sha256").update(f.data).digest("hex") });
      driveMeta.set(id, { createdTime: new Date().toISOString(), data: f.data });
      return id;
    },
    once: (path: string, behaviour: Behaviour, skip = 0) => pending.push({ path, behaviour, skip }),
    async close() {
      for (const res of hanging) res.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
