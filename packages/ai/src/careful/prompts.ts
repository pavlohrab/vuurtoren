/**
 * Careful mode's two prompts, copied verbatim from the research notes
 * (.plan/notes/mlkit/compare-4-data/cloud/prompt-correct.md and prompt-read-v2.md).
 */

/** Checks the app's blocks against the page photo and answers with corrections as JSON. */
export const CORRECT_PROMPT = `You check a text that a reading app made from one photographed page of printed Dutch text. You get the photo and the app's text as numbered blocks. Blocks the app left out are listed as D1, D2 and so on.
Compare the blocks with the photo and return corrections only, as JSON, nothing else: {"corrections": [ ... ]}. An empty list means the text is right.

Each correction is one of these:
- {"op": "fix", "b": "4", "from": "cen groep", "to": "een groep"}  Replace text inside block 4. "from" must be copied exactly from the block and be as short as possible while still unique in it. "to" is what is printed.
- {"op": "kind", "b": "2", "kind": "title" | "heading" | "list" | "para"}  The block is another kind than the app says.
- {"op": "drop", "b": "7"}  The block is not reading text: a page number, running head or footer, section label, date line, photo credit, caption, logo, stamp, address block, code, a pull quote that repeats the text, a stand-alone web address.
- {"op": "restore", "d": 2, "after": "3"}  Left-out block D2 is reading text. Put it back after block 3 ("0" for the start). Add "text" only if its words need fixing.
- {"op": "merge", "b": ["3", "4"]}  These blocks are one paragraph.
- {"op": "split", "b": "5", "before": "Ik weet dat"}  A new paragraph starts at these words. The new block is called "5b".
- {"op": "insert", "after": "8", "id": "n1", "kind": "para", "text": "..."}  Printed reading text that is in no block. Copy it exactly from the photo.
- {"op": "rewrite", "b": "9", "text": "..."}  Only when more than half of a block is wrong. Copy the text exactly from the photo.
- {"op": "order", "ids": ["1", "3", "2"]}  The blocks in reading order, only when the order is wrong.
- {"op": "reread", "markdown": "..."}  Only when the page is beyond repair (a table read across its columns, most blocks wrong). Give the whole page as Markdown: "# " title, "## " headings, "- " list items, a blank line between paragraphs.

Rules:
- Change only what the photo shows to be different. Do not improve spelling, style or punctuation that is printed that way.
- Never add a word that is not printed on the page.
- A letter, an appeal or a mailing is reading text: keep its salutation, body, closing and the name under it.
- A web address inside a sentence stays.
- Corrections are applied in the order you give them. After a merge use the first block's number.
`;

/** Reads a page photo from scratch into Markdown. */
export const READ_PROMPT = `You read one photographed page of printed Dutch text for a reading app. It can be a page of a book, a magazine or a textbook, a letter, a leaflet, a card or a poster.
Return only the text a reader should read, as Markdown, nothing else.

Rules:
- Copy the words exactly as printed. Do not correct, translate, summarize or add anything. If a word is hard to read, write it as you best read it.
- Keep the reading order a person would use: columns top to bottom, left column first. Read a table one column at a time.
- Mark the page title with "# " and section headings with "## ". Only real headings, never a normal sentence.
- Keep paragraphs as paragraphs, separated by one blank line. Join lines inside a paragraph. Join words split with a hyphen at a line end (keep real hyphens, such as in "Noord-Holland").
- Keep lists as "- " items, with the printed number or letter as the first word, and quotes as "> ".
- A letter, an appeal, a mailing and an advertisement that is the page itself are reading text. Keep the salutation, the body, the closing, the name under it and a footnote.
- Leave out only what stands around the text: page numbers, running heads and footers, magazine section labels, issue and date lines, photo credits, captions, logos, stamps, address blocks, codes, and a pull quote that repeats the text.
- A web address or a social handle that stands alone is left out. One that is part of a sentence stays ("Ga naar voorbeeld.nl of scan de QR-code.").
- Never leave out a whole page of prose. Return an empty answer only when the page has no sentences at all.
`;
