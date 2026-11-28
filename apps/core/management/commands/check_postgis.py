from django.core.management.base import BaseCommand, CommandError

from apps.core.postgis import run_spatial_check


class Command(BaseCommand):
    help = "Executa uma consulta espacial simples para confirmar que o PostGIS responde."

    def handle(self, *args, **options):
        report = run_spatial_check()
        if not 15 <= report.distance_km <= 25:
            raise CommandError(f"Distância inesperada: {report.distance_km:.1f} km.")
        self.stdout.write(
            self.style.SUCCESS(
                f"PostGIS {report.postgis_version} · distância de teste {report.distance_km:.1f} km"
            )
        )
