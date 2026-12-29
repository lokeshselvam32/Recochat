import unittest
from unittest.mock import patch

import app as recochat_app
from recochat.collection_cleaning import search_arxiv
from recochat.literature_map import build_baseline_literature_map


SAMPLE_ARXIV_ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2401.00001v1</id>
    <published>2024-01-01T00:00:00Z</published>
    <title>LLM Agents for Automated Literature Mapping</title>
    <summary>We propose an LLM agent pipeline that searches arXiv and clusters related work. It improves PhD survey speed.</summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Alan Turing</name></author>
    <arxiv:doi>10.48550/arXiv.2401.00001</arxiv:doi>
    <link title="pdf" href="http://arxiv.org/pdf/2401.00001v1" type="application/pdf"/>
    <category term="cs.CL"/>
    <category term="cs.AI"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2402.00002v1</id>
    <published>2024-02-10T00:00:00Z</published>
    <title>Hierarchical Clustering of Scientific Abstracts</title>
    <summary>This paper introduces a graph-based clustering method for scholarly abstracts. Experiments show strong coherence.</summary>
    <author><name>Grace Hopper</name></author>
    <category term="cs.IR"/>
  </entry>
</feed>
"""


class _MockResponse:
    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        return None


class ArxivLiteratureMapTests(unittest.TestCase):
    def setUp(self):
        self.client = recochat_app.app.test_client()

    @patch("recochat.collection_cleaning.requests.get")
    def test_search_arxiv_parses_atom_entries(self, mock_get):
        mock_get.return_value = _MockResponse(SAMPLE_ARXIV_ATOM)
        papers = search_arxiv("LLM literature mapping", limit=10, category="cs.CL")
        self.assertEqual(len(papers), 2)
        self.assertEqual(papers[0]["arxiv_id"], "2401.00001v1")
        self.assertEqual(papers[0]["source_api"], "arXiv")
        self.assertEqual(papers[0]["year"], 2024)
        self.assertIn("cs.CL", papers[0]["categories"])
        self.assertEqual(papers[0]["pdf_url"], "http://arxiv.org/pdf/2401.00001v1")

    @patch("recochat.collection_cleaning.requests.get")
    def test_arxiv_endpoint_returns_cleaned_papers(self, mock_get):
        mock_get.return_value = _MockResponse(SAMPLE_ARXIV_ATOM)
        resp = self.client.get("/api/arxiv?q=literature+mapping&limit=5")
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(len(data["papers"]), 2)
        self.assertEqual(data["papers"][0]["title"], "LLM Agents for Automated Literature Mapping")

    def test_arxiv_endpoint_requires_query(self):
        resp = self.client.get("/api/arxiv")
        self.assertEqual(resp.status_code, 400)

    def test_baseline_literature_map_clusters_and_summarises(self):
        papers = [
            {
                "title": "Paper A",
                "year": 2024,
                "abstract": "First sentence here. Second sentence.",
                "categories": ["cs.CL"],
                "url": "http://arxiv.org/abs/1",
            },
            {
                "title": "Paper B",
                "year": 2023,
                "abstract": "Another abstract sentence. More details.",
                "categories": ["cs.IR"],
                "url": "http://arxiv.org/abs/2",
            },
        ]
        result = build_baseline_literature_map("LLM Agents", papers)
        self.assertEqual(result["provider"], "Baseline")
        self.assertEqual(len(result["clusters"]), 2)
        self.assertEqual(len(result["summaries"]), 2)
        self.assertEqual(result["summaries"][0]["summary"], "First sentence here.")

    @patch.dict("os.environ", {"GEMINI_API_KEY": "", "GROQ_API_KEY": "", "OPENROUTER_API_KEY": ""}, clear=False)
    def test_literature_map_endpoint_falls_back_to_baseline(self):
        resp = self.client.post(
            "/api/literature-map",
            json={
                "topic": "LLM Agents",
                "papers": [
                    {"title": "Paper A", "abstract": "Summary A.", "categories": ["cs.CL"]},
                    {"title": "Paper B", "abstract": "Summary B.", "categories": ["cs.AI"]},
                ],
            },
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["provider"], "Baseline")
        self.assertEqual(len(data["clusters"]), 2)
        self.assertEqual(len(data["summaries"]), 2)


if __name__ == "__main__":
    unittest.main()
