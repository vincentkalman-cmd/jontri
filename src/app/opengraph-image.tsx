import { ImageResponse } from "next/og";

export const alt = "Jontri: One AI crew. Six jobs. Zero days off.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// Site palette (home.css): ink, paper, aqua signal.
const INK = "#0b0c0e";
const PAPER = "#f2efe9";
const MUTE = "#a8a39a";
const SIG = "#35e0c2";
const SIG_2 = "#9cf1e1";

const HEAD_TEXT = "jontri One AI crew. Six jobs. Zero days off.";
const SERVICES = "AI receptionist · Lead prospecting · Chatbot · Reviews · AI search";
const FOOTER = "Done-for-you AI for growing businesses · jontri.com";

/**
 * Load a Google font as TTF holding only `text`'s glyphs (next/og can't read the site's bundled woff2).
 * Returns null if Google is unreachable; the image then falls back to the default font.
 */
async function loadFont(family: string, weight: number, text: string): Promise<ArrayBuffer | null> {
  try {
    const css = await fetch(
      `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}&text=${encodeURIComponent(text)}`,
    ).then((r) => r.text());
    const url = css.match(/src: url\((.+?)\) format\('(?:truetype|opentype|woff)'\)/)?.[1];
    if (!url) return null;
    return await fetch(url).then((r) => r.arrayBuffer());
  } catch {
    return null;
  }
}

export default async function OpengraphImage() {
  const [display, body] = await Promise.all([
    loadFont("Bricolage Grotesque", 800, HEAD_TEXT),
    loadFont("Inter", 500, SERVICES + FOOTER),
  ]);
  const headFont = display ? "Bricolage" : "sans-serif";
  const bodyFont = body ? "Inter" : "sans-serif";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          backgroundColor: INK,
          backgroundImage: [
            "radial-gradient(circle at 88% 8%, rgba(53,224,194,0.30), transparent 45%)",
            "radial-gradient(circle at 70% 100%, rgba(90,170,255,0.14), transparent 50%)",
            "radial-gradient(circle at 0% 100%, rgba(53,224,194,0.08), transparent 40%)",
          ].join(", "),
          color: PAPER,
          fontFamily: bodyFont,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              backgroundColor: SIG,
              transform: "rotate(45deg)",
              boxShadow: `0 0 28px ${SIG}`,
            }}
          />
          <div style={{ fontFamily: headFont, fontSize: 44, fontWeight: 800, letterSpacing: "-0.04em" }}>jontri</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontFamily: headFont,
              fontSize: 92,
              fontWeight: 800,
              lineHeight: 0.98,
              letterSpacing: "-0.04em",
            }}
          >
            <div>One AI crew. Six jobs.</div>
            <div style={{ color: SIG_2 }}>Zero days off.</div>
          </div>
          <div style={{ marginTop: 30, fontSize: 28, color: MUTE, lineHeight: 1.4 }}>
            {SERVICES}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 24, color: SIG }}>
          <div style={{ width: 10, height: 10, borderRadius: 999, backgroundColor: SIG }} />
          {FOOTER}
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        ...(display ? [{ name: "Bricolage", data: display, weight: 800 as const, style: "normal" as const }] : []),
        ...(body ? [{ name: "Inter", data: body, weight: 500 as const, style: "normal" as const }] : []),
      ],
    },
  );
}
