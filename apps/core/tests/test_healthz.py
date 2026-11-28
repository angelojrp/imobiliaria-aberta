from django.test import TestCase


class HealthzTests(TestCase):
    def test_reports_database_ok(self):
        response = self.client.get("/healthz/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})

    def test_rejects_post(self):
        self.assertEqual(self.client.post("/healthz/").status_code, 405)
