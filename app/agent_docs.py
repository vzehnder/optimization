"""Public navigation manuals, independent of the user's data and the React build."""
from __future__ import annotations

import json
import re
from html import escape
from pathlib import Path
from typing import NamedTuple

from fastapi import APIRouter, Request, Response
from fastapi.responses import HTMLResponse, PlainTextResponse
from markdown_it import MarkdownIt


ROOT = Path(__file__).resolve().parents[1] / "docs" / "agents"
BASE = "/docs/agents"
GUIDES = json.loads((ROOT / "guides.json").read_text(encoding="utf-8"))
router = APIRouter(include_in_schema=False)
renderer = MarkdownIt("commonmark", {"html": False})


def react_link_header(request: Request) -> str:
    """Advertise the guide even to clients that do not run the SPA."""
    path = request.url.path.removeprefix("/react").rstrip("/")
    section = request.query_params.get("section", "")
    for target in (f"{path}?section={section}", path):
        for slug, pattern in GUIDES.items():
            if re.fullmatch(pattern, target):
                return guide_links(slug)
    return guide_links("index")


def guide_links(slug: str) -> str:
    return f'</llms.txt>; rel="describedby", <{BASE}/{slug}.md>; rel="alternate"; type="text/markdown"'


def read_guide(slug: str) -> str:
    return (ROOT / f"{slug}.md").read_text(encoding="utf-8")


class Chapter(NamedTuple):
    slug: str
    title: str
    summary: str
    markdown: str


def chapters():
    for slug in GUIDES:
        body = read_guide(slug)
        heading, summary, _ = body.split("\n\n", 2)
        yield Chapter(slug, heading.removeprefix("# "), summary, body)


def index_markdown() -> str:
    lines = [
        read_guide("index").rstrip(),
        "",
        "[Markdown completo](/llms-full.txt) reúne todas las guías en un archivo.",
        "",
        "## Guías por tarea",
        "",
    ]
    for chapter in chapters():
        lines.append(f"- [{chapter.title}]({BASE}/{chapter.slug}.md): {chapter.summary}")
    return "\n".join(lines) + "\n"


def full_markdown() -> str:
    contents = [read_guide("index").rstrip(), "", "## Guías por tarea", ""]
    sections = []
    anchors = {}
    for chapter in chapters():
        anchor = "#" + chapter.title.lower().replace(" ", "-")
        anchors[chapter.slug] = anchor
        contents.append(f"- [{chapter.title}]({anchor})")
        # Nest each guide under the document title.
        sections.append(re.sub(r"^(?=#{1,5} )", "#", chapter.markdown.rstrip(), flags=re.MULTILINE))
    body = "\n\n".join(["\n".join(contents), *sections])
    for slug, anchor in anchors.items():
        body = body.replace(f"]({BASE}/{slug}.md)", f"]({anchor})")
    return body + "\n"


@router.get("/llms-full.txt")
@router.get(f"{BASE}/completo.md")
def complete_guide(request: Request):
    media_type = "text/markdown" if request.url.path.endswith(".md") else "text/plain"
    return Response(full_markdown(), media_type=media_type, headers={"Link": '</llms.txt>; rel="describedby"'})


@router.get("/llms.txt")
def llms_index():
    return PlainTextResponse(index_markdown(), headers={"Link": f'<{BASE}>; rel="help"'})


@router.get(BASE)
@router.get(f"{BASE}/")
def directory():
    return guide("index")


@router.get(f"{BASE}/{{slug}}")
def guide(slug: str):
    markdown = slug.endswith(".md")
    slug = slug.removesuffix(".md")
    if slug == "index":
        body = index_markdown() if markdown else read_guide("index")
    elif slug in GUIDES:
        body = read_guide(slug)
    else:
        return Response(status_code=404)
    if markdown:
        return Response(body, media_type="text/markdown", headers={"Link": '</llms.txt>; rel="describedby"'})

    # Keep links inside the HTML reader. Plain-text consumers follow the .md links directly.
    for name in GUIDES:
        body = body.replace(f"]({BASE}/{name}.md)", f"]({BASE}/{name})")
    article = renderer.render(body)
    if slug == "index":
        article += directory_list()
        partial = '<a href="#guias">Por guía</a>'
    else:
        partial = markdown_download(slug, "Markdown de esta guía")
    title = escape(body.splitlines()[0].removeprefix("# "))
    css = (ROOT / "reader.css").read_text(encoding="utf-8")
    return HTMLResponse(f"""<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title} · Documentación</title>
  <link rel="describedby" href="/llms.txt">
  <link rel="alternate" type="text/markdown" href="{BASE}/{slug}.md">
  <style>{css}</style>
</head>
<body>
  <header><div>
    <a href="{BASE}"><span aria-hidden="true">Z</span> EnergyDispatch</a>
    <a href="/react">Abrir aplicación <b aria-hidden="true">↗</b></a>
  </div></header>
  <main>
    <nav aria-label="Documentación">
      <a href="{BASE}">Documentación</a>
      {partial}
      {markdown_download("completo", "Markdown completo")}
    </nav>
    <article>{article}</article>
    <footer>
      <a href="{BASE}#guias">Todas las guías</a>
      <a href="{BASE}/index.md" type="text/markdown">Índice en Markdown</a>
      <a href="/llms.txt">llms.txt</a>
    </footer>
  </main>
</body>
</html>""")


def markdown_download(slug: str, label: str, *, title: str = "") -> str:
    filename = "EnergyDispatch" if slug == "completo" else slug
    name = f' aria-label="Markdown de {escape(title)}"' if title else ""
    return (
        f'<a class="download" href="{BASE}/{slug}.md" type="text/markdown"'
        f' download="{filename}.md"{name}>{label} <span aria-hidden="true">↓</span></a>'
    )


def directory_list() -> str:
    items = []
    for chapter in chapters():
        items.append(
            f'<li><div><a href="{BASE}/{chapter.slug}">{escape(chapter.title)}</a>'
            f'<p>{escape(chapter.summary)}</p></div>'
            f'{markdown_download(chapter.slug, "Markdown", title=chapter.title)}</li>'
        )
    return (
        '<h2 id="guias">Guías por tarea</h2>'
        '<p>Abre una guía para leerla o descarga su archivo Markdown.</p>'
        '<ul class="guides">' + "".join(items) + "</ul>"
    )
