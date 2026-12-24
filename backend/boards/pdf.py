import logging

from pypdf import PdfReader

logger = logging.getLogger(__name__)

# Every download of a PDF uses the 5 GB of monthly transfer shared with Postgres.
MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 30


class PdfRejected(Exception):
    """The message is shown to the user."""


def read_slides(file):
    """Returns the text of each page, or raises PdfRejected."""
    try:
        reader = PdfReader(file)
        encrypted = reader.is_encrypted
        page_count = 0 if encrypted else len(reader.pages)
    except Exception as error:  # A damaged file can fail almost anywhere in pypdf.
        raise PdfRejected("This file isn't a PDF, or it's damaged.") from error

    if encrypted:
        raise PdfRejected("This PDF is password-protected. Remove the protection first.")
    if page_count == 0:
        raise PdfRejected("This PDF has no pages.")
    if page_count > MAX_PAGES:
        raise PdfRejected(
            f"This PDF has {page_count} pages. The limit is {MAX_PAGES}."
        )

    slides = [page_text(reader, index) for index in range(page_count)]
    # Scans have no text. A normal deck can have a few slides that are only pictures.
    if sum(bool(text) for text in slides) * 2 < page_count:
        raise PdfRejected(
            "Most pages of this PDF have no text. Scanned documents aren't supported."
        )
    return slides


def page_text(reader, index):
    try:
        text = reader.pages[index].extract_text()
    except Exception:  # One bad page shouldn't lose the document.
        logger.warning("Couldn't read the text of page %s", index + 1, exc_info=True)
        return ""
    # Postgres can't store these: null characters, and halves of a character pair.
    return text.replace("\0", "").encode("utf-8", "ignore").decode().strip()
