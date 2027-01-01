import { formatCreci } from "../site/creci.js";
import { formatWhatsapp, whatsappUrl } from "../site/settings.js";
import { memberInitials, memberPhoto, type TeamMember } from "../site/team.js";
import { Icon } from "./icons.js";
import { portraitImage } from "./images.js";

/** Prefixo das fotos da equipe no site (src/routes/team.tsx). */
export const TEAM_PHOTO_PREFIX = "/equipe/fotos";

/** Foto quadrada da pessoa ou, sem ela, as iniciais, decorativas: o nome está ao lado. */
export function MemberPhoto({
  member,
  size,
  prefix = TEAM_PHOTO_PREFIX,
}: {
  member: TeamMember;
  size: number;
  prefix?: string;
}): JSX.Element {
  const photo = memberPhoto(member);
  if (!photo) {
    return (
      <span class="member-nophoto">
        <svg viewBox="0 0 100 100" focusable="false" aria-hidden="true">
          <text x="50" y="50" dy=".35em" text-anchor="middle" safe>
            {memberInitials(member.name)}
          </text>
        </svg>
      </span>
    );
  }
  const image = portraitImage(prefix, photo, size);
  return (
    <img
      src={image.src}
      srcset={image.srcset}
      sizes={`${size}px`}
      width={image.width}
      height={image.height}
      alt={`Foto de ${member.name}`}
      loading="lazy"
    />
  );
}

/** Cartão de uma pessoa da equipe: foto, nome, função, CRECI, WhatsApp e Instagram. */
export function MemberCard({ member }: { member: TeamMember }): JSX.Element {
  return (
    <li class="member">
      <div class="ph">
        <MemberPhoto member={member} size={88} />
      </div>
      <div class="info">
        <h3 class="member-name" safe>
          {member.name}
        </h3>
        {member.role ? (
          <span class="small t2" safe>
            {member.role}
          </span>
        ) : (
          ""
        )}
        {member.creci ? (
          <span class="xs muted" safe>
            {formatCreci(member.creci)}
          </span>
        ) : (
          ""
        )}
        <div class="acts">
          <a
            class="btn btn-primary btn-sm"
            href={whatsappUrl(member.whatsapp)}
            rel="noopener noreferrer"
            aria-label={`Conversar com ${member.name} no WhatsApp`}
          >
            <Icon name="chat" size={18} />
            WhatsApp
          </a>
          {member.instagram ? (
            <a
              class="icon-btn"
              href={member.instagram}
              rel="noopener noreferrer"
              aria-label={`Instagram de ${member.name}`}
            >
              <Icon name="instagram" />
            </a>
          ) : (
            ""
          )}
        </div>
      </div>
    </li>
  );
}

/** Faixa com a única pessoa visível da equipe, na home (com 1 pessoa não há página /equipe). */
export function MemberBand({ member }: { member: TeamMember }): JSX.Element {
  return (
    <section class="agent-band" aria-labelledby="fale-direto">
      <div class="stack">
        <div class="who">
          <span class="avatar-frame">
            <MemberPhoto member={member} size={80} />
          </span>
          <div class="stack who-text">
            <h2 id="fale-direto" class="who-name" safe>
              {member.name}
            </h2>
            {member.role || member.creci ? (
              <span class="small t2" safe>
                {[member.role, member.creci ? formatCreci(member.creci) : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : (
              ""
            )}
          </div>
        </div>
        <p class="t2">
          Fale direto pelo WhatsApp: mando fotos extras, vídeo e marco a visita no horário que for
          melhor para você.
        </p>
      </div>
      <div class="row">
        <a
          class="btn btn-primary"
          href={whatsappUrl(member.whatsapp)}
          rel="noopener noreferrer"
          aria-label={`Conversar com ${member.name} no WhatsApp`}
        >
          <Icon name="chat" />
          Conversar no WhatsApp
        </a>
        <span class="t2 num" safe>
          {formatWhatsapp(member.whatsapp)}
        </span>
      </div>
    </section>
  );
}
