"""LLM-agent paper summarisation and thematic literature mapping for PhD scholars."""

from collections import Counter, defaultdict
import re

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "in",
    "into", "is", "it", "its", "of", "on", "or", "our", "that", "the", "their",
    "this", "to", "using", "via", "we", "with", "based", "study", "paper",
    "approach", "method", "model", "models", "results", "show", "propose",
    "proposed", "analysis", "system", "data", "learning", "research",
}


def _tokenize(text):
    tokens = re.findall(r"[a-z]{3,}", (text or "").lower())
    return [t for t in tokens if t not in STOPWORDS]


def _extract_first_sentence(text):
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return "Abstract not reported."
    match = re.split(r"(?<=[.!?])\s+", cleaned, maxsplit=1)
    sentence = match[0] if match else cleaned
    if len(sentence) > 260:
        sentence = sentence[:257].rstrip() + "..."
    return sentence


def build_literature_map_prompt(topic, papers):
    """Build a structured prompt for an LLM agent to summarise and cluster papers into a literature map."""
    lines = [
        f"You are an expert PhD Literature Mapping Agent. Topic: {topic or 'General Research'}.",
        "Analyze the following scholarly papers (mostly arXiv preprints and related works).",
        "1. Summarize each paper in 1-2 crisp sentences (core problem, method, and finding).",
        "2. Cluster related papers into 3 to 6 coherent thematic clusters.",
        "3. Identify relationships (edges) between clusters (e.g., 'extends', 'contrasts with', 'applies').",
        "4. Highlight 2-4 candidate research gaps for a PhD scholar.",
        "",
        "Return ONLY valid JSON with this exact schema:",
        "{",
        '  "topic": "...",',
        '  "overview": "2-3 sentence synthesis of the research landscape",',
        '  "clusters": [',
        '    {"id": "c1", "label": "Cluster Name", "theme": "Short description", "paper_indices": [0, 1]}',
        "  ],",
        '  "edges": [',
        '    {"source": "c1", "target": "c2", "relation": "extends"}',
        "  ],",
        '  "summaries": [',
        '    {"index": 0, "title": "...", "summary": "...", "methodology": "...", "cluster_id": "c1"}',
        "  ],",
        '  "gaps": ["Candidate gap 1", "Candidate gap 2"]',
        "}",
        "",
        "Papers:",
    ]
    for idx, paper in enumerate(papers):
        title = paper.get("title") or "Untitled work"
        year = paper.get("year") or "n.d."
        cats = ", ".join(paper.get("categories") or []) or (paper.get("journal") or "arXiv")
        abstract = (paper.get("abstract") or "No abstract provided.")[:700]
        lines.append(f"[{idx}] ({year}) {title} | {cats}\nAbstract: {abstract}")
    return "\n".join(lines)


def build_baseline_literature_map(topic, papers):
    """Deterministic fallback that summarises and clusters papers without an external LLM call."""
    if not papers:
        return {
            "topic": topic or "General Research",
            "overview": "No papers provided to build a literature map.",
            "clusters": [],
            "edges": [],
            "summaries": [],
            "gaps": [],
            "provider": "Baseline",
        }

    # Group by primary arXiv category if available, otherwise by top keyword
    buckets = defaultdict(list)
    for idx, paper in enumerate(papers):
        cats = paper.get("categories") or []
        if cats:
            key = cats[0]
        else:
            tokens = _tokenize(f"{paper.get('title', '')} {paper.get('abstract', '')}")
            counts = Counter(tokens)
            key = counts.most_common(1)[0][0].title() if counts else "General"
        buckets[key].append(idx)

    # Limit to at most 6 clusters by merging smallest into "Related Works"
    sorted_buckets = sorted(buckets.items(), key=lambda item: len(item[1]), reverse=True)
    if len(sorted_buckets) > 6:
        top = sorted_buckets[:5]
        other_indices = []
        for _, idxs in sorted_buckets[5:]:
            other_indices.extend(idxs)
        top.append(("Related Works", other_indices))
        sorted_buckets = top

    clusters = []
    index_to_cluster = {}
    for c_idx, (label, idxs) in enumerate(sorted_buckets, start=1):
        cid = f"c{c_idx}"
        clusters.append({
            "id": cid,
            "label": label,
            "theme": f"Papers grouped under {label} ({len(idxs)} papers).",
            "paper_indices": idxs,
        })
        for p_idx in idxs:
            index_to_cluster[p_idx] = cid

    edges = []
    for i in range(len(clusters) - 1):
        edges.append({
            "source": clusters[i]["id"],
            "target": clusters[i + 1]["id"],
            "relation": "related_to",
        })

    summaries = []
    for idx, paper in enumerate(papers):
        summaries.append({
            "index": idx,
            "title": paper.get("title") or "Untitled work",
            "year": paper.get("year"),
            "url": paper.get("url"),
            "summary": _extract_first_sentence(paper.get("abstract")),
            "methodology": "Not reported",
            "cluster_id": index_to_cluster.get(idx, "c1"),
        })

    return {
        "topic": topic or "General Research",
        "overview": (
            f"Mapped {len(papers)} papers into {len(clusters)} thematic clusters "
            f"for '{topic or 'the selected topic'}'."
        ),
        "clusters": clusters,
        "edges": edges,
        "summaries": summaries,
        "gaps": [
            "Cross-cluster evaluation: few papers benchmark methods across multiple sub-domains.",
            "Reproducibility: standardized datasets and open-weight baselines remain unevenly reported.",
        ],
        "provider": "Baseline",
    }


def normalize_literature_map(raw_map, topic, papers, provider="LLM"):
    """Validate and normalize an LLM-generated literature map against the input papers."""
    if not isinstance(raw_map, dict) or not raw_map.get("clusters"):
        return build_baseline_literature_map(topic, papers)

    clusters = []
    valid_cids = set()
    for i, cluster in enumerate(raw_map.get("clusters") or [], start=1):
        if not isinstance(cluster, dict):
            continue
        cid = str(cluster.get("id") or f"c{i}")
        valid_cids.add(cid)
        indices = [
            idx for idx in (cluster.get("paper_indices") or [])
            if isinstance(idx, int) and 0 <= idx < len(papers)
        ]
        clusters.append({
            "id": cid,
            "label": str(cluster.get("label") or f"Cluster {i}"),
            "theme": str(cluster.get("theme") or ""),
            "paper_indices": indices,
        })

    if not clusters:
        return build_baseline_literature_map(topic, papers)

    edges = []
    for edge in raw_map.get("edges") or []:
        if not isinstance(edge, dict):
            continue
        src = str(edge.get("source") or "")
        tgt = str(edge.get("target") or "")
        if src in valid_cids and tgt in valid_cids and src != tgt:
            edges.append({
                "source": src,
                "target": tgt,
                "relation": str(edge.get("relation") or "related_to"),
            })

    raw_summaries = {
        s.get("index"): s
        for s in (raw_map.get("summaries") or [])
        if isinstance(s, dict) and isinstance(s.get("index"), int)
    }
    summaries = []
    for idx, paper in enumerate(papers):
        item = raw_summaries.get(idx, {})
        cid = str(item.get("cluster_id") or clusters[0]["id"])
        if cid not in valid_cids:
            cid = clusters[0]["id"]
        summaries.append({
            "index": idx,
            "title": paper.get("title") or "Untitled work",
            "year": paper.get("year"),
            "url": paper.get("url"),
            "summary": str(item.get("summary") or _extract_first_sentence(paper.get("abstract"))),
            "methodology": str(item.get("methodology") or "Not reported"),
            "cluster_id": cid,
        })

    gaps = [str(g) for g in (raw_map.get("gaps") or []) if str(g).strip()]
    return {
        "topic": str(raw_map.get("topic") or topic or "General Research"),
        "overview": str(raw_map.get("overview") or f"Literature map of {len(papers)} papers."),
        "clusters": clusters,
        "edges": edges,
        "summaries": summaries,
        "gaps": gaps,
        "provider": provider,
    }
