// Passkey: entrada (tela /entrar) e cadastro (tela de Segurança e última etapa do /instalar).
// Usa o bundle do @simplewebauthn/browser (global SimpleWebAuthnBrowser) e os
// endpoints do Better Auth em /api/auth/passkey/*. Sem dependências de build.
(() => {
  const webauthn = window.SimpleWebAuthnBrowser;

  function setStatus(element, message) {
    const status = element.closest("section, form")?.querySelector("[data-passkey-status]");
    if (status) status.textContent = message;
  }

  async function readJson(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || `HTTP ${response.status}`);
      error.code = data.code;
      throw error;
    }
    return data;
  }

  function friendlyError(error) {
    if (error && error.name === "NotAllowedError") return "Operação cancelada ou expirada.";
    if (error && error.code === "SESSION_NOT_FRESH") {
      return "Por segurança, saia e entre de novo antes de cadastrar a digital ou o rosto.";
    }
    return "Não deu certo com a digital ou o rosto. Tente de novo.";
  }

  async function login(button) {
    setStatus(button, "Aguardando o aparelho…");
    try {
      const optionsJSON = await readJson(
        await fetch("/api/auth/passkey/generate-authenticate-options"),
      );
      const response = await webauthn.startAuthentication({ optionsJSON });
      await readJson(
        await fetch("/api/auth/passkey/verify-authentication", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ response }),
        }),
      );
      window.location.assign(nextPage(button, "/painel"));
    } catch (error) {
      setStatus(button, friendlyError(error));
    }
  }

  // Destino depois da entrada ou do cadastro: data-passkey-next (só caminho do próprio site).
  function nextPage(element, fallback) {
    const next = element.dataset.passkeyNext;
    return next && /^\/(?![/\\])/.test(next) ? next : fallback;
  }

  async function register(form) {
    const name = new FormData(form).get("name")?.toString().trim() || "Aparelho";
    setStatus(form, "Aguardando o aparelho…");
    try {
      const query = new URLSearchParams({ name });
      const optionsJSON = await readJson(
        await fetch(`/api/auth/passkey/generate-register-options?${query}`),
      );
      const response = await webauthn.startRegistration({ optionsJSON });
      await readJson(
        await fetch("/api/auth/passkey/verify-registration", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ response, name }),
        }),
      );
      window.location.assign(nextPage(form, "/painel/seguranca?aviso=passkey-cadastrada"));
    } catch (error) {
      setStatus(form, friendlyError(error));
    }
  }

  const supported = webauthn?.browserSupportsWebAuthn();
  // Explicações para quem está num navegador sem passkey (ex.: no /instalar).
  if (!supported) {
    for (const element of document.querySelectorAll("[data-passkey-unsupported]")) {
      element.hidden = false;
    }
  }
  for (const button of document.querySelectorAll("[data-passkey-login]")) {
    if (!supported) {
      button.disabled = true;
      setStatus(
        button,
        "Este navegador não aceita a entrada com a digital ou o rosto. Use um navegador atualizado ou o link por e-mail.",
      );
      continue;
    }
    button.addEventListener("click", () => login(button));
  }
  for (const form of document.querySelectorAll("form[data-passkey-register]")) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!supported) {
        setStatus(form, "Este navegador não aceita a entrada com a digital ou o rosto.");
        return;
      }
      register(form);
    });
  }
})();
