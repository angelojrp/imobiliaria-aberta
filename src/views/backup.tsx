import { EXPORT_SNOOZE_DAYS, type ExportReminder } from "../portability/last-export.js";
import { CsrfField } from "./forms.js";
import { Icon } from "./icons.js";

export const BACKUP_PAGE_PATH = "/painel/dados";
export const BACKUP_SNOOZE_PATH = `${BACKUP_PAGE_PATH}/lembrete/adiar`;

/** "2026-12-27" vira "27/12/2026". */
export const brazilianDay = (day: string): string => day.split("-").reverse().join("/");

/** Aviso do Início, só do dono, quando a cópia dos dados está atrasada (#531). */
export function BackupReminder({
  reminder,
  csrf,
}: {
  reminder: ExportReminder;
  csrf: string;
}): JSX.Element {
  const { lastExport } = reminder;
  return (
    <div class="alert alert-warn" role="status" data-backup-reminder>
      <Icon name="alert" />
      <div class="stack second-entry">
        <p>
          <b>
            {lastExport
              ? `Sua última cópia dos dados é de ${brazilianDay(lastExport)}.`
              : "Você ainda não guardou uma cópia dos seus dados."}
          </b>{" "}
          <a href={BACKUP_PAGE_PATH}>Baixar uma cópia</a>
        </p>
        <form method="post" action={BACKUP_SNOOZE_PATH}>
          <CsrfField token={csrf} />
          <button type="submit" class="btn btn-secondary btn-sm">
            {`Lembrar daqui a ${EXPORT_SNOOZE_DAYS} dias`}
          </button>
        </form>
      </div>
    </div>
  );
}
