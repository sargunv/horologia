import { Platform, StyleSheet, Text, View } from "react-native";

interface InlineSpan {
  kind: "text" | "bold" | "italic" | "code";
  text: string;
}

const INLINE_RE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;

function parseInline(raw: string): InlineSpan[] {
  const spans: InlineSpan[] = [];
  let lastIndex = 0;
  for (const match of raw.matchAll(INLINE_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      spans.push({ kind: "text", text: raw.slice(lastIndex, idx) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      spans.push({ kind: "bold", text: token.slice(2, -2) });
    } else if (token.startsWith("`") && token.endsWith("`")) {
      spans.push({ kind: "code", text: token.slice(1, -1) });
    } else if (token.startsWith("*") && token.endsWith("*")) {
      spans.push({ kind: "italic", text: token.slice(1, -1) });
    }
    lastIndex = idx + token.length;
  }
  if (lastIndex < raw.length) {
    spans.push({ kind: "text", text: raw.slice(lastIndex) });
  }
  return spans;
}

export function MarkdownText({
  content,
  color,
  codeBg,
  fontSize = 15,
}: {
  content: string;
  color: string;
  codeBg: string;
  fontSize?: number;
}) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const lineHeight = Math.round(fontSize * 1.42);

  return (
    <View style={styles.root}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <View key={i} style={styles.blank} />;
        }

        const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
        if (headingMatch) {
          const text = headingMatch[2] ?? "";
          return (
            <Text
              key={i}
              style={[
                styles.heading,
                { color, fontSize: fontSize + 1, lineHeight },
              ]}
            >
              {renderSpans(parseInline(text), color, codeBg)}
            </Text>
          );
        }

        const bulletMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
        if (bulletMatch) {
          const text = bulletMatch[1] ?? "";
          return (
            <View key={i} style={styles.bulletRow}>
              <Text
                style={[styles.bulletMark, { color, fontSize, lineHeight }]}
              >
                •
              </Text>
              <Text
                style={[styles.bulletText, { color, fontSize, lineHeight }]}
              >
                {renderSpans(parseInline(text), color, codeBg)}
              </Text>
            </View>
          );
        }

        return (
          <Text key={i} style={{ color, fontSize, lineHeight }}>
            {renderSpans(parseInline(line), color, codeBg)}
          </Text>
        );
      })}
    </View>
  );
}

function renderSpans(spans: InlineSpan[], color: string, codeBg: string) {
  return spans.map((span, idx) => {
    if (span.kind === "bold") {
      return (
        <Text key={idx} style={styles.bold}>
          {span.text}
        </Text>
      );
    }
    if (span.kind === "italic") {
      return (
        <Text key={idx} style={styles.italic}>
          {span.text}
        </Text>
      );
    }
    if (span.kind === "code") {
      return (
        <Text
          key={idx}
          style={[styles.code, { color, backgroundColor: codeBg }]}
        >
          {` ${span.text} `}
        </Text>
      );
    }
    return span.text;
  });
}

const styles = StyleSheet.create({
  root: {
    gap: 4,
  },
  blank: {
    height: 4,
  },
  heading: {
    fontWeight: "700",
    marginTop: 2,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 6,
    paddingLeft: 4,
  },
  bulletMark: {
    fontWeight: "600",
  },
  bulletText: {
    flex: 1,
  },
  bold: {
    fontWeight: "700",
  },
  italic: {
    fontStyle: "italic",
  },
  code: {
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    fontSize: 13,
  },
});
