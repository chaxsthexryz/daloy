import { useLanguage } from "./Language";
import { useState } from "react";
import { CopyMorphButton } from "./motion-brew";

export function FormEmbed({ link }: { link: string }) {
  const { t } = useLanguage();
  const [result, setResult] = useState<"copied" | "manual" | null>(null);
  const code = `<iframe src="${link}/embed" title="${t("Request form")}" style="width:100%;border:0" height="600" loading="lazy"></iframe>\n<a href="${link}">${t("Open the form")}</a>`;

  return (
    <>
      <CopyMorphButton
        value={code}
        label={t("Copy embed code")}
        copiedLabel={t("Copied")}
        className="ops-button ops-panel-btn"
        onCopied={() => setResult("copied")}
        onManual={() => setResult("manual")}
      />
      {result === "copied" && <span role="status">{t("Embed code copied.")}</span>}
      {result === "manual" && (
        <label>{t("Copy this HTML into your website")}<textarea readOnly value={code} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}
