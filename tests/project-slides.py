"""Independent, offline OPC and OOXML smoke test. Requires python-pptx."""
import argparse
import io
import posixpath
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

from pptx import Presentation


def verify(path, pages):
    with ZipFile(path) as z:
        assert z.testzip() is None
        parts = set(z.namelist())
        assert len(parts) == len(z.namelist())
        for name in parts:
            assert not name.startswith("/") and ".." not in name.split("/")
            if not name.endswith((".xml", ".rels")):
                continue
            root = ElementTree.fromstring(z.read(name))
            if name.endswith(".rels"):
                folder = posixpath.dirname(posixpath.dirname(name))
                ids = set()
                for rel in root:
                    assert rel.get("TargetMode") != "External"
                    target = posixpath.normpath(posixpath.join(folder, rel.get("Target")))
                    assert target in parts, target
                    key = rel.get("Id")
                    assert key and key not in ids
                    ids.add(key)
    deck = Presentation(path)
    assert len(deck.slides) == pages
    assert deck.slide_width * 9 == deck.slide_height * 16
    for slide in deck.slides:
        assert slide.slide_layout.slide_master
        texts = [sh.text for sh in slide.shapes if sh.has_text_frame and sh.text]
        assert len(texts) >= 3
        ids = set()
        for shape in slide.shapes:
            assert shape.shape_id not in ids
            ids.add(shape.shape_id)
            assert shape.left >= 0 and shape.top >= 0
            assert shape.left + shape.width <= deck.slide_width
            assert shape.top + shape.height <= deck.slide_height
    edited = io.BytesIO()
    title = next(sh for sh in deck.slides[0].shapes if sh.has_text_frame and sh.text)
    title.text = "Edit & reload <验收>"
    deck.save(edited)
    assert any(sh.has_text_frame and sh.text == title.text
               for sh in Presentation(edited).slides[0].shapes)
    print(f"PASS editable {pages}-slide file, 16:9, {len(parts)} parts, XML, links, bounds, text round-trip")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    parser.add_argument("--pages", type=int, required=True)
    args = parser.parse_args()
    verify(args.path, args.pages)
