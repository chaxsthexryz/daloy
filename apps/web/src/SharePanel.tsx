import "./editor-overlays.css";
import { useState } from "react";
import type { FormField, Trigger } from "@daloy/engine";
import { FormEmbed } from "./FormEmbed";
import { useLanguage } from "./Language";
import { CopyMorphButton } from "./motion-brew";
import { Sheet } from "./Sheet";

/** What the Share sheet needs: the workflow slug, the published trigger, its row id (the form link) and its webhook path. */
export type ShareInfo = { slug: string; live: Trigger | null; triggerId: string | null; webhookPath: string | null };

/** Triggers that someone outside kymavo can start, so the editor offers Share for them (T5). */
export const shareable = (type: string) => type === "form" || type === "webhook";

const CloseIcon = () => (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/** A read-only value with a Copy button. A refused clipboard leaves the field selected so it can be copied by hand. */
function Copyable({ label, value, rows }: { label: string; value: string; rows?: number }) {
  const { t } = useLanguage();
  const [state, setState] = useState<"copied" | "manual" | null>(null);
  return (
    <div className="e5-share-field">
      <label className="e5-sr-only" htmlFor={`share-${label}`}>
        {label}
      </label>
      <div className="e5-share-input-row">
        {rows ? (
          <textarea
            id={`share-${label}`}
            aria-label={label}
            readOnly
            rows={rows}
            value={value}
            onFocus={(e) => e.target.select()}
            spellCheck={false}
          />
        ) : (
          <input
            id={`share-${label}`}
            aria-label={label}
            readOnly
            value={value}
            onFocus={(e) => e.target.select()}
          />
        )}
        <CopyMorphButton
          value={value}
          label={t("Copy")}
          copiedLabel={t("Copied")}
          ariaLabel={t("Copy {what}", { what: label })}
          className="e5-share-copy-btn"
          onCopied={() => setState("copied")}
          onManual={() => setState("manual")}
        />
      </div>
      {state === "copied" && (
        <span className="e5-share-desc" role="status">
          {t("Copied.")}
        </span>
      )}
      {state === "manual" && (
        <span className="e5-share-desc" role="status">
          {t("Copy failed. Select the text and copy it yourself.")}
        </span>
      )}
    </div>
  );
}

/** Sample JSON for a webhook call: the listed fields with placeholder values, or one example key. */
export function webhookSample(fields: FormField[] | undefined): string {
  if (!fields?.length) return JSON.stringify({ event: "test" });
  return JSON.stringify(
    Object.fromEntries(fields.map((f) => [f.name, f.type === "number" ? 1 : f.type === "email" ? "ana@example.com" : f.label])),
  );
}

/** O5: One clean bordered Share dialog with every way to start this workflow from outside: form link, website embed, AI apps (MCP), or webhook URL + curl. */
export function ShareSheet({ info, onClose }: { info: ShareInfo; onClose: () => void }) {
  const { t } = useLanguage();
  const live = info.live;
  return (
    <Sheet title={t("Share and embed")} className="e5-share-sheet" onClose={onClose}>
      <div className="e5-dialog-head">
        <h3>{t("Share and embed")}</h3>
        <button
          type="button"
          className="e5-dialog-close"
          aria-label={t("Close")}
          onClick={(e) => {
            const dialog = e.currentTarget.closest("dialog");
            if (dialog) dialog.close();
            else onClose();
          }}
        >
          <CloseIcon />
        </button>
      </div>
      {!live || !shareable(live.type) ? (
        <div className="e5-share-sec">
          <p className="e5-share-desc">
            {t("Publish first. Links here start the published version, so there is nothing to share until then.")}
          </p>
        </div>
      ) : live.type === "form" ? (
        <FormShare slug={info.slug} formLink={`${location.origin}/forms/${info.triggerId ?? ""}`} />
      ) : (
        <WebhookShare url={`${location.origin}/hooks/${info.webhookPath ?? ""}`} config={live.config} />
      )}
      <div className="e5-share-foot">
        <button type="button" className="wk-button" onClick={onClose}>
          {t("Done")}
        </button>
      </div>
    </Sheet>
  );
}

function FormShare({ slug, formLink }: { slug: string; formLink: string }) {
  const { t } = useLanguage();
  return (
    <>
      <section className="e5-share-sec">
        <h4>{t("Form link")}</h4>
        <p className="e5-share-desc">{t("Anyone with the link can fill in the form. Each answer starts a run.")}</p>
        <Copyable label={t("Form link")} value={formLink} />
        <a className="e5-share-link" href={formLink} target="_blank" rel="noreferrer">
          {t("Open the form")}
        </a>
      </section>
      <section className="e5-share-sec e5-share-inline">
        <div className="e5-share-inline-copy">
          <h4>{t("On your website")}</h4>
          <p className="e5-share-desc">{t("Paste the form into any page of your site.")}</p>
        </div>
        <div className="actions">
          <FormEmbed link={formLink} />
        </div>
      </section>
      <section className="e5-share-sec">
        <h4>{t("AI apps")}</h4>
        <p className="e5-share-desc">
          {t("An MCP client such as Claude Desktop can start this automation as the tool {tool}. It needs an API token with Run access.", {
            tool: slug,
          })}
        </p>
        <Copyable label={t("MCP server")} value={`${location.origin}/mcp`} />
        <a className="e5-share-link" href="#/tokens">
          {t("Manage API tokens")}
        </a>
      </section>
    </>
  );
}

function WebhookShare({ url, config }: { url: string; config: Record<string, unknown> }) {
  const { t } = useLanguage();
  const secret = typeof config.hmacSecret === "string" ? config.hmacSecret : null;
  const body = webhookSample(config.fields as FormField[] | undefined);
  const curl = secret
    ? `BODY='${body}'\nTS=$(date +%s)\nSIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')\ncurl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -H "X-Daloy-Timestamp: $TS" \\\n  -H "X-Daloy-Signature: sha256=$SIG" \\\n  -d "$BODY"`
    : `curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d '${body}'`;
  return (
    <>
      <section className="e5-share-sec">
        <h4>{t("Webhook URL")}</h4>
        <Copyable label={t("Webhook URL")} value={url} />
        <p className="e5-share-desc">
          {secret
            ? t(
                "Calls must be signed with the secret {name}: X-Daloy-Signature is sha256= and the hex HMAC-SHA256 of the timestamp, a dot and the raw body, with X-Daloy-Timestamp in unix seconds. Unsigned calls are refused.",
                { name: secret },
              )
            : t("Anyone with this URL can start a run. Add a signing secret in the trigger settings to refuse other callers.")}
        </p>
      </section>
      <section className="e5-share-sec">
        <h4>{t("Try it from a terminal")}</h4>
        <Copyable label={t("curl example")} value={curl} rows={secret ? 8 : 3} />
        {secret && (
          <p className="e5-share-desc">
            {t("Set SECRET to the value of {name} first. Never paste the secret into a shared chat.", { name: secret })}
          </p>
        )}
      </section>
    </>
  );
}
