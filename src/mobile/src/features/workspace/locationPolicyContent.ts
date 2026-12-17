export type PolicyBlock =
  { kind: 'paragraph'; text: string } | { kind: 'item'; marker: string; text: string };

export interface PolicySection {
  heading?: string;
  blocks: PolicyBlock[];
}

// Only recognize explicit list markers, never renumber or rewrite Owner's clauses.
const listMarker = /^(\d+[.)]|[•●▪◦*-]|–|—)\s+(.+)$/u;

/** Format legacy free-text policies without changing their stored content or order. */
export function parseLocationPolicyContent(content: string): PolicySection[] {
  const lines = content
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim());
  const sections: PolicySection[] = [];
  let current: PolicySection | undefined;
  let separated = true;

  function start(heading?: string) {
    const section: PolicySection = { ...(heading ? { heading } : {}), blocks: [] };
    sections.push(section);
    return section;
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line) {
      separated = true;
      continue;
    }
    const item = listMarker.exec(line);
    let nextIndex = index + 1;
    while (nextIndex < lines.length && !lines[nextIndex]) nextIndex++;
    const next = lines[nextIndex];
    // Plain heading followed by a list is the Owner's existing template format.
    // Require a paragraph boundary to avoid promoting a wrapped clause to a heading.
    const heading =
      !item &&
      !!next &&
      (/^#{1,6}\s+\S/u.test(line) ||
        (separated &&
          line.length <= 150 &&
          (line.endsWith(':') || (!/[.!?;]$/u.test(line) && listMarker.test(next)))));

    if (heading) {
      current = start(line);
    } else {
      if (!current || (separated && !current.heading && !item && current.blocks.length > 0))
        current = start();

      if (item) {
        current.blocks.push({ kind: 'item', marker: item[1], text: item[2] });
      } else {
        const previous = current.blocks[current.blocks.length - 1];
        if (previous && !separated) previous.text += `\n${line}`;
        else current.blocks.push({ kind: 'paragraph', text: line });
      }
    }
    separated = false;
  }
  return sections;
}
