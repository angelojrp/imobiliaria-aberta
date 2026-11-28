from io import StringIO

from django.contrib.gis.geos import Point
from django.core.management import call_command
from django.test import TestCase

from apps.core.postgis import PORTO_SEGURO, SANTA_CRUZ_CABRALIA, run_spatial_check


class PostgisTests(TestCase):
    def test_spatial_query_returns_plausible_distance(self):
        report = run_spatial_check()

        self.assertTrue(report.postgis_version.startswith("3."))
        self.assertAlmostEqual(report.distance_km, 18.9, delta=1.0)

    def test_geos_is_available_in_the_application_image(self):
        origin = Point(*SANTA_CRUZ_CABRALIA, srid=4326)
        destination = Point(*PORTO_SEGURO, srid=4326)

        self.assertEqual(origin.srid, 4326)
        self.assertGreater(origin.distance(destination), 0)

    def test_management_command(self):
        output = StringIO()
        call_command("check_postgis", stdout=output)

        self.assertIn("PostGIS 3.", output.getvalue())
