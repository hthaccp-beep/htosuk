/** Sizes for the staff scan (9.85, owner 11 Dec 2026: "save as pdf as smallest file"). Shared so tests and the server agree. */
export const scanPdfLimits = {
  /** Most pages in one scanned document. */
  pages: 8,
  /** PDF page image: greyscale, this many pixels wide, aiming for about 150-250 KB a page. */
  pdfWidth: 1600,
  pdfPageBytes: 350 * 1024,
  /** AI reading sections: greyscale JPEG, sharp enough for small print. */
  aiWidth: 2200,
  sectionBytes: 900 * 1024,
  /** Small colour copy of each original photo, kept as evidence. */
  colourWidth: 1600,
  colourBytes: 400 * 1024,
};
/** Scanned PDF pages are read through prepared sections, one section page number per PDF page. */
export const maxPreparedPage = scanPdfLimits.pages;
