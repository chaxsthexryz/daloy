import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LanguageContext } from "./Language";
import { TemplateField } from "./TemplateField";
import { variableGroups } from "./lib/variables";

const render = (ui: React.ReactElement, language: "en" | "tl" = "en") =>
  renderToStaticMarkup(<LanguageContext.Provider value={{ language, setLanguage: () => undefined }}>{ui}</LanguageContext.Provider>);

describe("TemplateField", () => {
  it("renders inline human-friendly chips while keeping raw {{...}} value and [data-variable-target]", () => {
    const groups = variableGroups(
      ["{{trigger.name}}", "{{trigger.service}}", "{{trigger.email}}"],
      [],
      { name: "Ana Cruz", service: "Swedish massage", email: "ana@example.com" },
      new Set(),
    );
    const html = render(
      <TemplateField
        label="Message"
        value="Hi {{trigger.name}}, your {{trigger.service}} is confirmed."
        onChange={() => undefined}
        multiline
        groups={groups}
        triggerType="form"
        triggerFields={[
          { name: "name", label: "Name" },
          { name: "service", label: "Service" },
          { name: "email", label: "Email address" },
        ]}
      />,
    );

    expect(html).toContain('data-variable-target=""');
    expect(html).toContain('data-value="Hi {{trigger.name}}, your {{trigger.service}} is confirmed."');
    expect(html).toContain('data-token="{{trigger.name}}"');
    expect(html).toContain("a7-data-chip-label\">Name</span>");
    expect(html).toContain("a7-data-chip-label\">Service</span>");
    expect(html).toContain("+ Insert data");
  });

  it("escapes HTML characters in literal text and token values", () => {
    const html = render(<TemplateField label="Subject" value="<script>alert(1)</script> {{trigger.email}}" onChange={() => undefined} />);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Email");
  });
});
