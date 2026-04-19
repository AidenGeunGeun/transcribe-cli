#!/usr/bin/env python3

import json
import sys
from pathlib import Path

from PIL import Image
from glmocr.utils.image_utils import crop_image_region, _open_pdf, _render_page_to_pil


def main() -> None:
    if len(sys.argv) != 5:
        fail(
            "transcribe-cli: crop_region.py expects input path, page index, bbox JSON, and output path."
        )

    input_path = Path(sys.argv[1]).expanduser().resolve()
    page_index = int(sys.argv[2])
    bbox = json.loads(sys.argv[3])
    output_path = Path(sys.argv[4]).expanduser().resolve()

    if not isinstance(bbox, list) or len(bbox) != 4:
        fail("transcribe-cli: crop_region.py received an invalid bbox.")

    image = load_page_image(input_path, page_index)
    cropped = crop_image_region(image, bbox)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cropped.save(output_path, format="PNG")


def load_page_image(input_path: Path, page_index: int):
    if input_path.suffix.lower() == ".pdf":
        document = _open_pdf(str(input_path))
        try:
            page = document.load_page(page_index)
            image, _ = _render_page_to_pil(page, dpi=200, max_width_or_height=3500)
            return image
        finally:
            document.close()

    image = Image.open(str(input_path))
    return image.convert("RGB") if image.mode != "RGB" else image


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    main()
