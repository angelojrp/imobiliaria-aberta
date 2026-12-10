import type { UpdateStatus } from "../updates/releases.js";
import { formatDate } from "./forms.js";
import { Icon } from "./icons.js";

/** Endereço do roteiro de atualização, para o dono seguir a partir do aviso. */
export const UPDATE_GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/updating.md";

/** Atualização da instalação por Docker (ADR-020), no guia do VPS. */
export const DOCKER_UPDATE_GUIDE_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/guides/docker.md#atualizar";

/**
 * Aviso de versão nova, só para o dono. Correção de segurança vira alerta.
 * Os links vêm da consulta já validada (https) e saem escapados.
 */
export function UpdateNotice({
  status,
  wizardLink,
  docker = false,
}: {
  status: UpdateStatus;
  /** Link do assistente de atualização; ausente com o assistente desligado. */
  wizardLink?: string | null;
  /**
   * Instalação por Docker (INSTALL_METHOD=docker, ADR-020): o assistente é da
   * hospedagem compartilhada, então o aviso leva ao guia do VPS.
   */
  docker?: boolean;
}): JSX.Element {
  const latest = status.newer[0];
  if (!latest) {
    if (!status.failed) return "";
    return (
      <div class="alert alert-info" role="status">
        <Icon name="info" />
        <span safe>
          {`Não foi possível verificar se há versão nova (${formatDate(status.checkedAt)}). O painel tenta de novo mais tarde.`}
        </span>
      </div>
    );
  }
  const others = status.newer.length - 1;
  return (
    <section
      class={status.security ? "update update-security" : "update"}
      role={status.security ? "alert" : "status"}
    >
      <h2>
        <Icon name={status.security ? "shield" : "info"} />
        {status.security ? "Atualização de segurança disponível" : "Versão nova disponível"}
      </h2>
      <p>
        A versão <strong safe>{latest.version}</strong> está disponível (instalada:{" "}
        <span safe>{status.installed}</span>)
        {others > 0 ? (
          <span
            safe
          >{`, junto com ${others} ${others === 1 ? "outra" : "outras"} desde a sua`}</span>
        ) : (
          ""
        )}
        .
      </p>
      {status.security ? (
        <p>
          <strong>Ela corrige falhas de segurança. Atualize o quanto antes.</strong>
        </p>
      ) : (
        ""
      )}
      {wizardLink && !docker ? (
        <p>
          <a
            class={status.security ? "btn btn-primary" : "btn btn-secondary"}
            href={wizardLink}
            rel="noopener noreferrer"
            target="_blank"
          >
            Atualizar com o assistente
          </a>
        </p>
      ) : (
        ""
      )}
      <ul>
        {status.newer.map((release) => (
          <li>
            <a href={release.url} rel="noopener noreferrer" target="_blank">
              Notas da versão <span safe>{release.version}</span>
            </a>
            {release.security ? " (segurança)" : ""}
          </li>
        ))}
      </ul>
      {docker ? (
        <p>
          <a href={DOCKER_UPDATE_GUIDE_URL} rel="noopener noreferrer" target="_blank">
            Como atualizar no servidor
          </a>
          : faça o backup do banco e das fotos, troque o número da versão da imagem no
          docker-compose.yml e rode <code>docker compose up -d</code>.
        </p>
      ) : (
        <p>
          <a href={UPDATE_GUIDE_URL} rel="noopener noreferrer" target="_blank">
            Como atualizar
          </a>
          : faça o backup do banco e da pasta de fotos e publique a versão nova pelo painel da
          hospedagem.
        </p>
      )}
    </section>
  );
}

/** Versão instalada, no rodapé do painel. */
export function InstalledVersion({ version }: { version: string }): JSX.Element {
  return (
    <footer class="pn-version">
      <small safe>{`Versão instalada: ${version}`}</small>
    </footer>
  );
}
