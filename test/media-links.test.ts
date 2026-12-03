import { describe, expect, it } from "vitest";
import {
  EMBED_ORIGINS,
  MEDIA_URL_MAX,
  normalizeMediaUrl,
  resolveMediaLink,
} from "../src/catalog/media-links.js";
import { contentSecurityPolicy } from "../src/csp.js";

describe("links de vídeo e de tour 360°", () => {
  describe("normalizeMediaUrl", () => {
    it("trata vazio como sem link e normaliza o endereço", () => {
      expect(normalizeMediaUrl(undefined)).toBeNull();
      expect(normalizeMediaUrl("   ")).toBeNull();
      expect(normalizeMediaUrl("  https://exemplo.com.br/video  ")).toBe(
        "https://exemplo.com.br/video",
      );
    });

    it.each([
      "http://exemplo.com.br/video",
      "ftp://exemplo.com.br/video",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//exemplo.com.br/video",
      "exemplo.com.br/video",
      "https://usuario:senha@exemplo.com.br/video",
      "https://localhost/video",
      "https://127.0.0.1/video",
      "https://[::1]/video",
      "https://exemplo.com.br/com espaço",
      `https://exemplo.com.br/${"a".repeat(MEDIA_URL_MAX)}`,
    ])("recusa %s", (raw) => {
      expect(normalizeMediaUrl(raw)).toBeUndefined();
    });
  });

  describe("resolveMediaLink", () => {
    it("sem link guardado, não há mídia", () => {
      expect(resolveMediaLink("video", null)).toBeNull();
      expect(resolveMediaLink("video", "")).toBeNull();
      expect(resolveMediaLink("video", "http://inseguro.example/v")).toBeNull();
    });

    it.each([
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", "dQw4w9WgXcQ"],
      ["https://youtu.be/dQw4w9WgXcQ?si=abc", "dQw4w9WgXcQ"],
      ["https://m.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ])("incorpora o YouTube %s sem cookies de rastreamento", (url, id) => {
      const link = resolveMediaLink("video", url);
      expect(link?.embed).toMatchObject({
        provider: "YouTube",
        src: `https://www.youtube-nocookie.com/embed/${id}`,
        origin: "https://www.youtube-nocookie.com",
      });
    });

    it("incorpora o Vimeo, com o código h de vídeo não listado", () => {
      expect(resolveMediaLink("video", "https://vimeo.com/123456789")?.embed?.src).toBe(
        "https://player.vimeo.com/video/123456789",
      );
      expect(resolveMediaLink("video", "https://vimeo.com/123456789/abcdef1234")?.embed?.src).toBe(
        "https://player.vimeo.com/video/123456789?h=abcdef1234",
      );
      expect(
        resolveMediaLink("video", "https://player.vimeo.com/video/123456789?h=abcdef1234")?.embed
          ?.src,
      ).toBe("https://player.vimeo.com/video/123456789?h=abcdef1234");
    });

    it("incorpora o Matterport e o Kuula como tour 360°", () => {
      expect(
        resolveMediaLink("tour", "https://my.matterport.com/show/?m=SxQL3iGyoDo&brand=0")?.embed,
      ).toMatchObject({
        provider: "Matterport",
        src: "https://my.matterport.com/show/?m=SxQL3iGyoDo",
        origin: "https://my.matterport.com",
      });
      expect(resolveMediaLink("tour", "https://kuula.co/share/7Hjk2?logo=0")?.embed).toMatchObject({
        provider: "Kuula",
        src: "https://kuula.co/share/7Hjk2",
        origin: "https://kuula.co",
      });
      expect(resolveMediaLink("tour", "https://kuula.co/share/collection/7Hjk2")?.embed?.src).toBe(
        "https://kuula.co/share/collection/7Hjk2",
      );
    });

    it("link fora da lista vale, mas só abre fora do site", () => {
      const link = resolveMediaLink("video", "https://videos.exemplo.com.br/casa.mp4");
      expect(link).toEqual({ kind: "video", url: "https://videos.exemplo.com.br/casa.mp4" });
    });

    it("não incorpora serviço de outro tipo de mídia", () => {
      expect(resolveMediaLink("tour", "https://youtu.be/dQw4w9WgXcQ")?.embed).toBeUndefined();
      expect(resolveMediaLink("video", "https://kuula.co/share/7Hjk2")?.embed).toBeUndefined();
    });

    it.each([
      "https://www.youtube.com/watch?v=curto",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ%22onload%3D%22x",
      "https://www.youtube.com/channel/UCxxxxxxxxxxxxxxxxxxxxxx",
      "https://youtube.com.mal.example/watch?v=dQw4w9WgXcQ",
      "https://vimeo.com/usuario",
      "https://player.vimeo.com/video/abc",
    ])("não incorpora %s", (url) => {
      expect(resolveMediaLink("video", url)?.embed).toBeUndefined();
    });

    it("não incorpora domínio parecido nem outra rota do Matterport", () => {
      expect(
        resolveMediaLink("tour", "https://my.matterport.com.mal.example/show/?m=SxQL3iGyoDo")
          ?.embed,
      ).toBeUndefined();
      expect(
        resolveMediaLink("tour", "https://my.matterport.com/models/SxQL3iGyoDo")?.embed,
      ).toBeUndefined();
    });
  });

  describe("contentSecurityPolicy", () => {
    it("sem origens, não libera nenhum frame", () => {
      const csp = contentSecurityPolicy();
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain("frame-src");
    });

    it("libera frame-src só para as origens pedidas", () => {
      const csp = contentSecurityPolicy(["https://player.vimeo.com"]);
      expect(csp).toContain("frame-src https://player.vimeo.com");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain("youtube");
    });

    it("a lista fechada tem só origens https exatas, sem curinga", () => {
      for (const origin of EMBED_ORIGINS) expect(origin).toMatch(/^https:\/\/[a-z.-]+$/);
    });
  });
});
