"""Bounded page rendering. Originals are never sent as instructions or URLs."""
import base64
from hashlib import sha256
from io import BytesIO
from threading import Lock
from PIL import Image, ImageOps, UnidentifiedImageError
from app.core.constants import MAX_PDF_PAGES
from app.core.errors import APIError
from app.rag.ingestion.pdf_validation import inspect_pdf

MAX_IMAGE_PIXELS = 40_000_000
VISION_LONG_EDGE = 1600
_RENDER_LOCK = Lock()  # PDFium must not run concurrently across threads.

def prepare_images(data, media_type, *, max_bytes, render=True):
    if not data or len(data) > max_bytes:
        raise APIError(413, 'file_too_large', 'Choose a nonempty file within the upload limit.')
    images = []
    if media_type == 'application/pdf':
        inspection = inspect_pdf(data, max_bytes=max_bytes)
        pages = inspection.page_count
        if render:
            import pypdfium2 as pdfium
            with _RENDER_LOCK:
                with pdfium.PdfDocument(data) as pdf:
                    for index in range(pages):
                        page = pdf[index]
                        try:
                            width, height = page.get_size()
                            if not (0 < width < 100000 and 0 < height < 100000):
                                raise APIError(422, 'invalid_file', 'The PDF has an unsupported page size.')
                            bitmap = page.render(scale=min(2.0, VISION_LONG_EDGE / max(width, height)))
                            try:
                                images.append(encode_image(bitmap.to_pil()))
                            finally:
                                bitmap.close()
                        finally:
                            page.close()
    elif media_type in ('image/jpeg', 'image/png', 'image/webp'):
        try:
            with Image.open(BytesIO(data)) as image:
                expected = {'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WEBP'}[media_type]
                if image.format != expected or image.width * image.height > MAX_IMAGE_PIXELS or getattr(image, 'n_frames', 1) != 1:
                    raise ValueError()
                image.verify()
            if render:
                with Image.open(BytesIO(data)) as image:
                    images.append(encode_image(ImageOps.exif_transpose(image)))
        except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
            raise APIError(422, 'invalid_file', 'Choose a valid, single-frame JPEG, PNG or WebP photo under 40 megapixels.') from None
        pages = 1
    else:
        raise APIError(415, 'unsupported_media_type', 'Choose a PDF, JPEG, PNG or WebP file.')
    if pages > MAX_PDF_PAGES:
        raise APIError(422, 'pdf_page_limit_exceeded', 'The file exceeds the page limit.')
    return {'page_count': pages, 'byte_count': len(data), 'sha256': sha256(data).hexdigest(), 'images': images}

def encode_image(image):
    image = image.convert('RGB')
    image.thumbnail((VISION_LONG_EDGE, VISION_LONG_EDGE))
    output = BytesIO()
    image.save(output, format='JPEG', quality=88)
    return base64.b64encode(output.getvalue()).decode('ascii')
