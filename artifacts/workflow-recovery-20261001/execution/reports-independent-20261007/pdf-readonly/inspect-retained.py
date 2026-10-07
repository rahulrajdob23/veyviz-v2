"""One offline inspection of retained W06 bytes; never connects to an owner."""
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import pdfplumber
import pypdfium2
from pypdf import PdfReader

folder = Path(__file__).resolve().parent
expected = {
    "retained-W06.pdf": "db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768",
    "frozen-snapshot.json": "a05e734b10c0a76d74c99f3512217a03dd15c7ff410587bb81bc4f4bd6f5eedf",
}
inputs = {}
for name, digest in expected.items():
    data = (folder / name).read_bytes()
    actual = hashlib.sha256(data).hexdigest()
    assert actual == digest, f"Input custody mismatch: {name}"
    inputs[name] = {"bytes": len(data), "sha256": actual}

snapshot = json.loads((folder / "frozen-snapshot.json").read_text(encoding="utf-8"))
reader = PdfReader(folder / "retained-W06.pdf")
root = reader.trailer["/Root"]
document = pypdfium2.PdfDocument(folder / "retained-W06.pdf")
pages = []
with pdfplumber.open(folder / "retained-W06.pdf") as layout:
    assert len(document) == len(reader.pages) == len(layout.pages)
    for index, (page, geometry) in enumerate(zip(reader.pages, layout.pages)):
        number = index + 1
        text = page.extract_text()
        text_path = folder / f"inspection-page-{number}.txt"
        text_path.write_text(text, encoding="utf-8")
        visual_page = document[index]
        text_page = visual_page.get_textpage()
        pdfium_text = text_page.get_text_range()
        (folder / f"inspection-page-{number}-pdfium.txt").write_text(pdfium_text, encoding="utf-8")
        bitmap = visual_page.render(scale=1.5)
        image_path = folder / f"inspection-page-{number}.png"
        bitmap.to_pil().save(image_path)
        outside = [
            {"text": c["text"], "box": [c["x0"], c["top"], c["x1"], c["bottom"]]}
            for c in geometry.chars
            if c["x0"] < -0.5 or c["x1"] > geometry.width + 0.5
            or c["top"] < -0.5 or c["bottom"] > geometry.height + 0.5
        ]
        fonts = []
        for name, reference in page["/Resources"].get("/Font", {}).items():
            font = reference.get_object()
            descriptor = font.get("/FontDescriptor")
            descriptor = descriptor.get_object() if descriptor else {}
            fonts.append({"resource": name, "baseFont": str(font.get("/BaseFont")),
                          "encoding": str(font.get("/Encoding")),
                          "toUnicode": "/ToUnicode" in font,
                          "embedded": any(key in descriptor for key in ["/FontFile", "/FontFile2", "/FontFile3"])})
        pages.append({"number": number, "widthPt": geometry.width, "heightPt": geometry.height,
                      "characters": len(geometry.chars), "outsidePageCharacters": outside,
                      "pypdfReplacementCharacters": text.count("\ufffd"),
                      "pdfiumReplacementCharacters": pdfium_text.count("\ufffd"),
                      "fonts": fonts, "image": image_path.name, "text": text_path.name,
                      "imageSha256": hashlib.sha256(image_path.read_bytes()).hexdigest()})
        bitmap.close()
        text_page.close()
        visual_page.close()
document.close()

template = snapshot["template"]
receipt = {
    "inspectedAt": datetime.now(timezone.utc).isoformat(),
    "mode": "offline_retained_bytes_only", "databaseQueries": 0, "runtimeActions": 0,
    "inputs": inputs, "pageCount": len(pages),
    "pdfMetadata": {k: str(v.get_object()) if hasattr(v, "get_object") else str(v)
                    for k, v in reader.metadata.items()},
    "catalog": {"keys": list(root.keys()), "lang": root.get("/Lang"),
                "structureTree": "/StructTreeRoot" in root, "markInfo": str(root.get("/MarkInfo")),
                "outlines": "/Outlines" in root, "outlineCount": len(reader.outline)},
    "pages": pages,
    "frozenFacts": {"meta": template["meta"], "summary": template["summary"],
                    "kpis": template["kpis"], "operatorFacts": template["operatorFacts"],
                    "incidentTotal": template["incidentFacts"]["total"],
                    "incidentTypes": template["incidentFacts"]["byType"],
                    "watchlistSources": {k: v for k, v in template["siteFacts"]["sources"].items()
                                         if k in ["watchlist", "watchlistProfiles", "watchlistProfileChanges"]}},
    "rendererQualification": "Historical enterprise-pdf-v1:pdfkit; not candidate Chromium proof",
    "visualInspection": "Pending human/model page-image inspection",
}
(folder / "inspection-receipt.json").write_text(json.dumps(receipt, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps({k: receipt[k] for k in ["pageCount", "pdfMetadata", "catalog", "pages"]}, ensure_ascii=True))
