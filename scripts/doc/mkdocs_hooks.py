"""What MkDocs does to the pages of the technical guide on top of the Markdown.

Declared under `hooks:` in mkdocs.yml. The technical guide has its own look
(docs/stylesheets/technical.css). Every other page, the home page first, comes out as
Material and docs/stylesheets/extra.css make it: nothing here changes it.

Three layout jobs, done here so that no page has to carry the markup, and so that they
work without JavaScript:

- a spec number at the end of a heading becomes a small tag, and leaves the menu;
- each table cell knows the name of its column, so that a wide table can turn into
  a list of blocks on a phone (docs/stylesheets/technical.css);
- an HTTP method alone in a cell is coloured by what it does.

A fourth one, at the end of the build: Mermaid, which draws the diagrams, is added
to the site. It is downloaded once from the npm registry, at a fixed version whose
hash is checked, and kept in `.cache/`. Readers get it from the site itself. Without
a network the site is built all the same, and a diagram shows its source.

The pages are the HTML Python-Markdown writes, whose tables are never nested.
"""

import hashlib
import io
import logging
import re
import subprocess
import tarfile
from pathlib import Path

from mkdocs.exceptions import PluginError

log = logging.getLogger("mkdocs.hooks.sowel")

# A new version: change both lines, and the name in docs/javascripts/diagrams.js.
MERMAID = "13.0.0"
MERMAID_SHA256 = "b53f1c4cf2da9c6c17fc1f09c47e5468a53df95b946bf971de53fcd675e0400f"

SPEC = re.compile(r"\s*\(((?:specs?|issue)\s[^()<]*\d|#\d+)\)\s*$")
HEADING = re.compile(r"(<h[2-4][^>]*>)(.*?)(<a class=\"headerlink\".*?</a>)?(</h[2-4]>)", re.S)
TABLE = re.compile(r"<table>.*?</table>", re.S)
ROW = re.compile(r"<tr>.*?</tr>", re.S)
HEAD_CELL = re.compile(r"<th[^>]*>(.*?)</th>", re.S)
CELL = re.compile(r"<td([^>]*)>(.*?)</td>", re.S)
CODE = re.compile(r"<code>([^<]*)</code>")
METHOD = re.compile(r"(?:<code>)?(GET|POST|PUT|PATCH|DELETE)(?:</code>)?")

EXTRA_SHEET = re.compile(r'(<link rel="stylesheet" href="[^"]*stylesheets/)extra\.css(")')
GOOGLE_FONTS = re.compile(r'<link[^>]*(?:fonts\.gstatic\.com|fonts\.googleapis\.com)[^>]*>')

# A name longer than this may break over two lines in a table cell.
LONG_NAME = 34


def _text(html):
    return re.sub(r"<[^>]+>", "", html).strip()


def _heading(match):
    start, title, link, end = match.groups()
    spec = SPEC.search(title)
    if spec is None:
        return match.group(0)
    tag = f'<span class="sowel-spec">{spec.group(1)}</span>'
    return f"{start}{title[: spec.start()]}{tag}{link or ''}{end}"


def _method_cell(content):
    """A cell holding only methods, `POST / DELETE` included."""
    parts = [part.strip() for part in content.split("/")] if "</code>" not in content else None
    if parts is None:
        parts = [part.strip() for part in re.split(r"(?<!<)/", content)]
    found = [METHOD.fullmatch(part) for part in parts]
    if not all(found):
        return None
    return " ".join(
        f'<code class="sowel-method" data-method="{m.group(1)}">{m.group(1)}</code>' for m in found
    )


def _breakable(name):
    """A name too long for its column breaks after an underscore, not anywhere."""
    return name.replace("_", "_<wbr>")


def _table(match):
    html = match.group(0)
    names = [_text(cell) for cell in HEAD_CELL.findall(html)]

    def row(row_match):
        index = -1

        def cell(cell_match):
            nonlocal index
            index += 1
            attributes, content = cell_match.groups()
            label = names[index] if index < len(names) else ""
            method = _method_cell(content.strip()) if content.strip() else None
            if method:
                return f"<td{attributes} data-bare>{method}</td>"
            content = CODE.sub(
                lambda code: f'<code class="sowel-long">{_breakable(code.group(1))}</code>'
                if len(code.group(1)) > LONG_NAME
                else f"<code>{_breakable(code.group(1))}</code>",
                content,
            )
            label = f' data-label="{label}"' if label else ""
            return f"<td{attributes}{label}>{content}</td>"

        return CELL.sub(cell, row_match.group(0))

    html = ROW.sub(row, html)
    if len(names) >= 3:
        html = html.replace("<table>", "<table data-stack>", 1)
    return html


def _clean_menu(items):
    """The spec numbers and the fourth-level headings stay out of the menu."""
    for item in items:
        item.title = SPEC.sub("", item.title)
        if item.level >= 3:
            item.children = []
        _clean_menu(item.children)


def _is_technical(page):
    """The pages of the "Technical Guide" tab, in both languages."""
    path = page.file.src_uri
    return path.startswith("technical/") or path in ("specs-index.md", "specs-index.fr.md")


def on_page_markdown(markdown, page, **_):
    if not _is_technical(page):
        page.meta["hide"] = [*page.meta.get("hide", []), "path", "footer"]
    return markdown


def on_post_page(output, page, **_):
    if not _is_technical(page):
        return output
    output, sheets = EXTRA_SHEET.subn(r"\1technical.css\2", output)
    if sheets != 1:
        raise PluginError(f"{page.file.src_uri}: stylesheets/extra.css not found once")
    # technical.css brings its own fonts, served by the site.
    return GOOGLE_FONTS.sub("", output)


def on_page_content(html, page, **_):
    if not _is_technical(page):
        return html
    _clean_menu(page.toc.items)
    html = HEADING.sub(_heading, html)
    return TABLE.sub(_table, html)


def _mermaid_archive(root):
    """The npm archive, from `.cache/` or from the registry. Its hash is always checked."""
    kept = root / ".cache" / "docs" / f"mermaid-{MERMAID}.tgz"
    if kept.exists():
        archive = kept.read_bytes()
    else:
        # curl rather than urllib: it trusts the certificates of the machine.
        url = f"https://registry.npmjs.org/mermaid/-/mermaid-{MERMAID}.tgz"
        command = ["curl", "--fail", "--silent", "--show-error", "--location", "--max-time", "60", url]
        archive = subprocess.run(command, check=True, capture_output=True).stdout
    if hashlib.sha256(archive).hexdigest() != MERMAID_SHA256:
        kept.unlink(missing_ok=True)
        raise ValueError("its hash is not the expected one")
    kept.parent.mkdir(parents=True, exist_ok=True)
    kept.write_bytes(archive)
    return archive


def on_post_build(config, **_):
    vendor = Path(config["site_dir"]) / "javascripts" / "vendor"
    try:
        archive = _mermaid_archive(Path(config["config_file_path"]).parent)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        log.warning("Mermaid could not be added, the diagrams will show their source: %s", error)
        return
    vendor.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(archive)) as package:
        for name, target in (
            ("package/dist/mermaid.min.js", f"mermaid-{MERMAID}.min.js"),
            ("package/LICENSE", "mermaid-LICENSE.txt"),
        ):
            (vendor / target).write_bytes(package.extractfile(name).read())
