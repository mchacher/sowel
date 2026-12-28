"""What MkDocs does to every page on top of the Markdown.

Declared under `hooks:` in mkdocs.yml. Three layout jobs, done here so that no
page has to carry the markup, and so that they work without JavaScript:

- a spec number at the end of a heading becomes a small tag, and leaves the menu;
- each table cell knows the name of its column, so that a wide table can turn into
  a list of blocks on a phone (docs/stylesheets/extra.css);
- an HTTP method alone in a cell is coloured by what it does.

Standard library only: the pages are the HTML Python-Markdown writes, whose tables
are never nested.
"""

import re

SPEC = re.compile(r"\s*\(((?:specs?|issue)\s[^()<]*\d|#\d+)\)\s*$")
HEADING = re.compile(r"(<h[2-4][^>]*>)(.*?)(<a class=\"headerlink\".*?</a>)?(</h[2-4]>)", re.S)
TABLE = re.compile(r"<table>.*?</table>", re.S)
ROW = re.compile(r"<tr>.*?</tr>", re.S)
HEAD_CELL = re.compile(r"<th[^>]*>(.*?)</th>", re.S)
CELL = re.compile(r"<td([^>]*)>(.*?)</td>", re.S)
CODE = re.compile(r"<code>([^<]*)</code>")
METHOD = re.compile(r"(?:<code>)?(GET|POST|PUT|PATCH|DELETE)(?:</code>)?")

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
                lambda code: f'<code class="sowel-long">{code.group(1)}</code>'
                if len(code.group(1)) > LONG_NAME
                else code.group(0),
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
    for item in items:
        item.title = SPEC.sub("", item.title)
        _clean_menu(item.children)


def on_page_content(html, page, **_):
    _clean_menu(page.toc.items)
    html = HEADING.sub(_heading, html)
    return TABLE.sub(_table, html)
