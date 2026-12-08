import { describe, expect, it } from "vitest";
import { err, Notice, noticeFor, ok, okKeep, warn } from "../src/views/forms.js";

describe("aviso de uma ação (#274)", () => {
  it("mostra cada tom com a cor, o papel e o ícone dele", async () => {
    const html = await Promise.all([
      <Notice notice={ok("Salvo.")} />,
      <Notice notice={warn("Nada mudou.")} />,
      <Notice notice={err("<b>Não deu</b>")} />,
      <Notice notice={okKeep("Informe o endereço novo.")} />,
    ]);
    // Só o sucesso some sozinho; o que pede providência fica na página.
    expect(html[0]).toContain('class="alert alert-ok toast" role="status"');
    expect(html[3]).toContain('class="alert alert-ok" role="status"');
    expect(html[1]).toContain('class="alert alert-warn" role="status"');
    expect(html[2]).toContain('class="alert alert-err" role="alert"');
    expect(html[2]).toContain("&lt;b>Não deu");
  });

  it("ignora código desconhecido ou herdado do objeto", () => {
    const notices = { salvo: ok("Salvo.") };
    expect(noticeFor(notices, "salvo")?.tone).toBe("ok");
    for (const code of [undefined, "", "outro", "constructor", "__proto__"]) {
      expect(noticeFor(notices, code)).toBeUndefined();
    }
  });
});
