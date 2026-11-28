"""Verificação mínima do PostGIS usada pelo comando e pelos testes."""

from dataclasses import dataclass

from django.db import connection

# Pontos fictícios aproximados, em WGS 84 (SRID 4326): centro de Santa Cruz
# Cabrália e centro de Porto Seguro, na Bahia.
SANTA_CRUZ_CABRALIA = (-39.0236, -16.2786)
PORTO_SEGURO = (-39.0647, -16.4435)


@dataclass(frozen=True)
class PostgisReport:
    postgis_version: str
    distance_km: float


def run_spatial_check() -> PostgisReport:
    with connection.cursor() as cursor:
        cursor.execute("SELECT postgis_lib_version()")
        (version,) = cursor.fetchone()
        cursor.execute(
            """
            SELECT ST_DistanceSphere(
                ST_SetSRID(ST_MakePoint(%s, %s), 4326),
                ST_SetSRID(ST_MakePoint(%s, %s), 4326)
            ) / 1000.0
            """,
            [*SANTA_CRUZ_CABRALIA, *PORTO_SEGURO],
        )
        (distance_km,) = cursor.fetchone()
    return PostgisReport(postgis_version=version, distance_km=float(distance_km))
