import re
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


class AgentDocumentationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        build = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        (build / "index.html").write_text('<div id="root"></div>', encoding="utf-8")
        app = create_app(database_url="sqlite:///:memory:", auth_enabled=True, frontend_dist=build)
        cls.client = cls.enterClassContext(TestClient(app, follow_redirects=False))

    def test_anonymous_visitor_can_discover_hydraulic_instructions_before_login(self):
        index = self.client.get("/llms.txt")
        self.assertEqual(index.status_code, 200)
        self.assertTrue(index.headers["content-type"].startswith("text/plain"))
        self.assertTrue(index.text.startswith("# EnergyDispatch"))
        self.assertIn("](/docs/agents/hidraulica.md)", index.text)
        guide = self.client.get("/docs/agents/hidraulica.md")
        self.assertEqual(guide.status_code, 200)
        self.assertTrue(guide.headers["content-type"].startswith("text/markdown"))
        self.assertIn("Revisar simulación", guide.text)
        self.assertIn("Ejecutar simulación", guide.text)
        self.assertEqual(self.client.get("/api/projects").status_code, 401)
        self.assertNotEqual(self.client.get("/openapi.json").status_code, 200)

    def test_full_markdown_includes_each_public_guide_once_and_links_between_chapters(self):
        index = self.client.get("/llms.txt").text
        self.assertIn("](/llms-full.txt)", index)
        full = self.client.get("/docs/agents/completo.md")
        self.assertEqual(full.status_code, 200)
        self.assertTrue(full.headers["content-type"].startswith("text/markdown"))
        self.assertEqual(self.client.get("/llms-full.txt").text, full.text)
        self.assertTrue(full.text.startswith("# EnergyDispatch"))
        self.assertIn("Revisar simulación", full.text)
        self.assertIn("Corrida candidata", full.text)
        self.assertNotIn("](/docs/agents/", full.text)
        for url in re.findall(r"\]\((/docs/agents/[^)]+\.md)\)", index):
            chapter = self.client.get(url).text
            self.assertEqual(full.text.count(f"## {chapter.splitlines()[0][2:]}\n"), 1)
            self.assertIn(chapter.splitlines()[2], full.text)

    def test_html_directory_and_articles_work_without_javascript(self):
        directory = self.client.get("/docs/agents")
        self.assertEqual(directory.status_code, 200)
        self.assertIn('href="/docs/agents/hidraulica"', directory.text)
        self.assertIn('href="/docs/agents/index.md"', directory.text)
        index = self.client.get("/llms.txt").text
        self.assertEqual(self.client.get("/docs/agents/index.md").text, index)
        guide_link = re.compile(r"\]\((/docs/agents/[^)]+\.md)\)")
        links = guide_link.findall(index)
        for link in links:
            with self.subTest(link=link):
                html = self.client.get(link.removesuffix(".md"))
                markdown = self.client.get(link)
                self.assertEqual(html.status_code, 200)
                self.assertEqual(markdown.status_code, 200)
                self.assertIn("text/html", html.headers["content-type"])
                self.assertIn(f'<link rel="alternate" type="text/markdown" href="{link}"', html.text)
                self.assertIn('<link rel="describedby" href="/llms.txt"', html.text)
                self.assertIn(f"<h1>{markdown.text.splitlines()[0][2:]}</h1>", html.text)
                self.assertIn(markdown.text.splitlines()[2], html.text)
                for related in guide_link.findall(markdown.text):
                    self.assertIn(related, links)
                    self.assertIn(f'href="{related.removesuffix(".md")}"', html.text)
        for name in ("README.md", "guides.json", "inexistente", "..%2Ftutorials%2FREADME.md"):
            self.assertEqual(self.client.get(f"/docs/agents/{name}").status_code, 404)

    def test_direct_visits_advertise_relevant_guides_without_disclosing_private_query_values(self):
        for page, guide in {
            "/react": "index",
            "/react/login": "index",
            "/react/projects/93": "proyectos",
            "/react/projects/93?section=reports": "informes",
            "/react/scenarios/93": "escenarios",
            "/react/scenario-versions/93": "versiones",
            "/react/scenarios/93/draft": "modelo",
            "/react/scenarios/93/hydraulic-diagram": "hidraulica",
            "/react/scenarios/93?variant=73&section=data": "series",
            "/react/time-series/catalog?q=privado": "series",
            "/react/scenarios/93/mesa?case=42&variant=73": "mesa-optimizacion",
            "/react/scenarios/93?section=runs": "resultados",
            "/react/runs/93": "resultados",
            "/react/scenarios/93/runs/compare": "comparaciones",
            "/react/client": "portal",
            "/react/console/93": "consola",
        }.items():
            with self.subTest(page=page):
                response = self.client.get(page)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response.headers.get("link"),
                    f'</llms.txt>; rel="describedby", </docs/agents/{guide}.md>; rel="alternate"; type="text/markdown"',
                )
                self.assertEqual(self.client.get(f"/docs/agents/{guide}.md").status_code, 200)
