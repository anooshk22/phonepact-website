#!/usr/bin/env python3
"""Offline checks for the public search and link previews. Run python -B tools/test-seo.py."""
from collections import defaultdict
from functools import lru_cache
from html.parser import HTMLParser
import json
from pathlib import Path
import struct
import unittest
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree


REPO = Path(__file__).resolve().parent.parent
BASE = "https://getphonepact.com/"
TITLE = "PhonePact | Screen Time Without Lockouts"
STORES = {
    "https://apps.apple.com/us/app/phonepact/id6786930042",
    "https://play.google.com/store/apps/details?id=com.getphonepact.phonepact",
}


class Page(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.meta = defaultdict(list)
        self.links = set()
        self.related = []
        self.in_related = False
        self.images = []
        self.entities = {}
        self.examples = []
        self.capture = None
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == "meta":
            self.meta[d.get("name") or d.get("property")].append(d.get("content", "").strip())
        if tag == "link" and d.get("rel") == "canonical":
            self.meta["canonical"].append(d.get("href"))
        if tag == "section" and "related" in d.get("class", "").split():
            self.in_related = True
        if tag == "a" and d.get("href"):
            self.links.add(d["href"])
            if self.in_related:
                self.related.append(d["href"])
        if tag == "img":
            self.images.append(d)
        if tag == "div" and set(d.get("class", "").split()) & {"hero__product", "mini-phone"}:
            self.examples.append(d)
        if tag in ("title", "h1") or (tag == "script" and d.get("type") == "application/ld+json"):
            self.capture = tag
            self.buffer = []

    def handle_data(self, data):
        if self.capture:
            self.buffer.append(data)

    def handle_endtag(self, tag):
        if tag == "section":
            self.in_related = False
        if self.capture != tag:
            return
        text = "".join(self.buffer)
        if tag == "script":
            graph = json.loads(text)
            for obj in graph.get("@graph", [graph]):
                if isinstance(obj.get("@type"), str):
                    self.entities[obj["@type"]] = obj
        else:
            self.meta[tag].append(" ".join(text.split()))
        self.capture = None


@lru_cache(maxsize=None)
def page(path):
    file = path + ("index.html" if not path or path.endswith("/") else ".html")
    return Page((REPO / file).read_text(encoding="utf-8"))


def published():
    root = ElementTree.parse(REPO / "sitemap.xml")
    return [node.text for node in root.iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]


class SearchTests(unittest.TestCase):
    def test_home_title_and_site_name_are_distinct(self):
        p = page("")
        for field in ("title", "og:title", "twitter:title"):
            self.assertEqual(p.meta[field], [TITLE])
        self.assertEqual(p.meta["og:site_name"], ["PhonePact"])
        self.assertEqual(p.meta["h1"][0].lower().rstrip("."), TITLE.split(" | ")[1].lower())
        for field in ("og:description", "twitter:description"):
            self.assertEqual(p.meta[field], p.meta["description"])
        site = p.entities["WebSite"]
        home = p.entities["WebPage"]
        self.assertEqual((site["name"], site["url"]), ("PhonePact", BASE))
        self.assertEqual(home["name"], TITLE)
        self.assertEqual(home["description"], p.meta["description"][0])
        self.assertEqual(home["isPartOf"]["@id"], site["@id"])
        self.assertEqual(home["mainEntity"]["@id"], p.entities["SoftwareApplication"]["@id"])
        self.assertIn("/support", p.links)
        self.assertIn("/what-is-phonepact", p.links)
        self.assertTrue(p.examples)
        self.assertTrue(all("data-nosnippet" in example for example in p.examples))

    def test_product_graph_matches_visible_links_and_preview_files(self):
        home = page("")
        app = home.entities["SoftwareApplication"]
        self.assertEqual(STORES & home.links, STORES)
        self.assertEqual(app["publisher"]["@id"], home.entities["Organization"]["@id"])
        for path in ("", "what-is-phonepact", "ethos", "studies", "blog/phonepact-vs-ourpact-owlpact-lockpact"):
            with self.subTest(path=path):
                obj = page(path).entities["SoftwareApplication"]
                for field in ("@id", "name", "url", "operatingSystem", "description"):
                    self.assertEqual(obj[field], app[field])
                for key in ("downloadUrl", "installUrl", "sameAs"):
                    self.assertEqual(set(obj[key]), STORES)
        image = home.entities["WebPage"]["primaryImageOfPage"]
        self.assertEqual(home.meta["og:image"], [image["url"]])
        self.assertEqual(home.meta["twitter:image"], [image["url"]])
        for obj in (image, home.entities["Organization"]["logo"]):
            self.assertTrue(obj["url"].startswith(BASE))
            path = REPO / urlsplit(obj["url"]).path.lstrip("/")
            with path.open("rb") as file:
                header = file.read(24)
            self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(struct.unpack(">II", header[16:24]), (obj["width"], obj["height"]))

    def test_public_pages_have_distinct_metadata_and_crawlable_paths(self):
        urls = published()
        self.assertIn(BASE, urls)
        self.assertEqual(len(set(urls)), len(urls))
        seen = {"title": {}, "description": {}}
        links = {}
        for url in urls:
            with self.subTest(url=url):
                self.assertTrue(url.startswith(BASE))
                self.assertFalse(urlsplit(url).query or urlsplit(url).fragment)
                p = page(url[len(BASE):])
                self.assertEqual(p.meta["canonical"], [url])
                self.assertEqual(p.meta["og:url"], [url])
                self.assertNotIn("noindex", " ".join(p.meta["robots"]).lower())
                for field in ("title", "h1", "description", "og:title", "twitter:title",
                              "og:description", "twitter:description", "og:image", "twitter:image"):
                    self.assertEqual(len(p.meta[field]), 1, field)
                    self.assertTrue(p.meta[field][0], field)
                for field, taken in seen.items():
                    value = p.meta[field][0].casefold()
                    self.assertNotIn(value, taken, f"Duplicate {field} on {url} and {taken.get(value)}")
                    taken[value] = url
                links[url] = {urljoin(url, href).split("#")[0].split("?")[0] for href in p.links}
        reached, pending = set(), [BASE]
        while pending:
            url = pending.pop()
            if url not in reached and url in links:
                reached.add(url)
                pending.extend(links[url] - reached)
        self.assertEqual(set(urls) - reached, set(), "Unreachable from the homepage")

    def test_blog_index_and_related_reading_use_published_articles(self):
        blog = BASE + "blog/"
        indexed = set(published())
        public = {u for u in indexed if u.startswith(blog) and u != blog}
        index = page("blog/")
        linked = {urljoin(blog, href) for href in index.links if href.startswith("/blog/") and href != "/blog/"}
        self.assertEqual(linked, public)
        self.assertIn("/#get-phonepact", index.links)
        self.assertEqual(index.entities["Blog"]["description"], index.meta["description"][0])
        for url in public:
            with self.subTest(url=url):
                p = page(url[len(BASE):])
                self.assertIn("/#get-phonepact", p.links)
                self.assertEqual(len(p.related), len(set(p.related)))
                for href in p.related:
                    self.assertIn(urljoin(url, href), indexed - {url})
                entity = p.entities["Article"]
                self.assertEqual(entity["mainEntityOfPage"], url)
                self.assertEqual(entity["isPartOf"]["@id"], index.entities["Blog"]["@id"])
                crumbs = p.entities["BreadcrumbList"]["itemListElement"]
                self.assertEqual(crumbs[0]["item"], blog)
                self.assertEqual([c["position"] for c in crumbs], list(range(1, len(crumbs) + 1)))
                for image in p.images:
                    if "post-hero" in image.get("class", "").split():
                        self.assertEqual(entity["image"], urljoin(url, image["src"]))
                        self.assertEqual(entity["image"], p.meta["og:image"][0])
                        self.assertNotEqual(image.get("loading"), "lazy")
                        self.assertTrue(image.get("alt", "").strip())

    def test_guide_buttons_point_to_the_canonical_download_section(self):
        for path in ("about-hank", "adhd-screens", "family-phone-peace", "beyond-blockers"):
            with self.subTest(path=path):
                self.assertIn("/#get-phonepact", page(path).links)

    def test_web_pacts_are_described_accurately_in_the_platform_answer(self):
        faq = page("what-is-phonepact")
        self.assertIn("/pacts/", faq.links)
        answers = faq.entities["FAQPage"]["mainEntity"]
        platform = next(o["acceptedAnswer"]["text"] for o in answers if "platform" in o["name"].lower())
        self.assertIn("write and sign a pact on the web", platform)
        for name in ("llms.txt", "what-is-phonepact.html"):
            self.assertNotIn("there is no web app", (REPO / name).read_text(encoding="utf-8").lower())

    def test_noindex_surfaces_are_excluded(self):
        robots = (REPO / "robots.txt").read_text(encoding="utf-8")
        self.assertIn("Sitemap: " + BASE + "sitemap.xml", robots)
        self.assertNotRegex(robots, r"(?im)^\s*disallow:\s*/\s*$")
        for path in ("join", "pacts/", "desk/"):
            with self.subTest(path=path):
                self.assertIn("noindex", " ".join(page(path).meta["robots"]).lower())
                self.assertNotIn(BASE + path, published())
        for path in ("research/", "share/"):
            self.assertFalse(any(url.startswith(BASE + path) for url in published()))

    def test_image_dimensions_reserve_space(self):
        for path in ("", "ethos"):
            for img in page(path).images:
                with self.subTest(path=path, src=img.get("src")):
                    for attr in ("width", "height"):
                        self.assertGreater(int(img[attr]), 0)
                    self.assertIn("alt", img)


if __name__ == "__main__":
    unittest.main(verbosity=2)
