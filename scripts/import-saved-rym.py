"""Read manually saved RYM chart HTML. Makes no network requests."""
from pathlib import Path
from html import unescape
from html.parser import HTMLParser
from urllib.parse import urlparse, unquote
from datetime import datetime, timezone
import argparse
import json
import re

class ChartParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.capture = None
        self.depth = 0
        self.text = []
        self.rank = None
        self.first_rank = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        ident = attrs.get("id", "")
        if re.fullmatch(r"pos\d+", ident) and self.first_rank is None:
            self.first_rank = int(ident[3:])
        if ident.startswith("page_charts_section_charts_item_"):
            if self.row:
                self.rows.append(self.row)
            self.row = {}
        if not self.row and self.row is None:
            return
        classes = attrs.get("class", "").split()
        field = None
        if tag == "a" and "page_charts_section_charts_item_link" in classes and "song" in classes:
            field = "title"
            self.row["sourceUrl"] = attrs.get("href", "")
        if "page_charts_section_charts_item_details_average_num" in classes:
            field = "rating"
        if "page_charts_section_charts_item_details_ratings" in classes:
            field = "count"
        if self.capture:
            self.depth += 1
        elif field:
            self.capture = field
            self.depth = 1
            self.text = []

    def handle_endtag(self, tag):
        if self.capture:
            self.depth -= 1
            if self.depth == 0:
                self.row[self.capture] = "".join(self.text).strip().lstrip("/").strip()
                self.capture = None

    def handle_data(self, data):
        if self.capture:
            self.text.append(data)

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("artist", help="Catalog artist ID, e.g. stevie-wonder")
    cli.add_argument("files", nargs="+", type=Path)
    cli.add_argument("--output", type=Path, default=Path("tmp/saved-rym-charts"))
    args = cli.parse_args()
    if not re.fullmatch(r"[a-z0-9-]+", args.artist):
        cli.error("Artist must be a catalog ID")
    args.output.mkdir(parents=True, exist_ok=True)
    seen = set()
    report = []
    for file in args.files:
        markup = file.read_text(encoding="utf-8-sig", errors="strict")
        saved = re.search(r"saved from url=\(\d+\)(\S+)", markup)
        if not saved:
            raise ValueError(f"{file}: no saved-page source URL")
        url = urlparse(saved[1])
        if url.hostname != "rateyourmusic.com" or f"a:{args.artist}/" not in unquote(url.path):
            raise ValueError(f"{file}: wrong artist or source")
        parser = ChartParser()
        parser.feed(markup)
        if parser.row:
            parser.rows.append(parser.row)
        rows = [r for r in parser.rows if all(r.get(k) for k in ("title", "sourceUrl", "rating", "count"))]
        if not rows or not parser.first_rank:
            raise ValueError(f"{file}: no chart ranks or rated songs")
        page = (parser.first_rank - 1) // 40 + 1
        if page in seen:
            report.append({"file": str(file), "page": page, "duplicate": True})
            continue
        seen.add(page)
        rows = [{**r, "count": re.sub(r"\s+", "", r["count"])} for r in rows]
        target = args.output / f"{args.artist}-{page}.json"
        target.write_text(json.dumps({
            "artist": args.artist, "url": saved[1], "rows": rows,
            "retrievedAt": datetime.fromtimestamp(file.stat().st_mtime, timezone.utc).isoformat(),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        report.append({"file": str(file), "page": page, "rows": len(rows),
                       "below20": sum(float(r["count"].rstrip("km")) < 20 for r in rows if not r["count"].endswith(("k", "m")))})
    result = {"files": report, "pages": sorted(seen),
              "missing": sorted(set(range(1, max(seen, default=0) + 1)) - seen)}
    (args.output / "import-report.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))

if __name__ == "__main__":
    main()
