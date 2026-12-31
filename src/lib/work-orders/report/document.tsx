import path from 'node:path';
import {
  Document,
  Page,
  Text,
  View,
  Image,
  Font,
  Svg,
  Rect,
  Path,
  renderToBuffer,
} from '@react-pdf/renderer';
import { ReportError, type Report, type Evidence } from './model';
export type Prepared = Evidence & { preview?: Buffer; dimensions?: string; warning?: string };
const navy = '#112c53',
  muted = '#445d79',
  rule = '0.6 solid #cbd9ea';
const page = {
  fontFamily: 'Noto',
  fontSize: 10,
  color: navy,
  paddingHorizontal: 42,
  paddingTop: 81,
  paddingBottom: 60,
};
const bold = { fontWeight: 700 as const };
const caption = { color: muted, fontSize: 8.5 };
const folder = path.join(process.cwd(), 'src/lib/work-orders/report/fonts');
Font.register({
  family: 'Noto',
  fonts: [
    { src: path.join(folder, 'NotoSans-Regular.ttf') },
    { src: path.join(folder, 'NotoSans-Bold.ttf'), fontWeight: 700 },
  ],
});
// Permit line breaks inside long identifiers without inserting visible hyphens.
Font.registerHyphenationCallback((word) =>
  word.length <= 12
    ? [word]
    : (word.match(/.{1,10}/gu) ?? [word]).map((string) => ({ string, hyphen: null })),
);

function Frame({ r }: { r: Report }) {
  return (
    <>
      <View
        fixed
        style={{
          position: 'absolute',
          top: 27,
          left: 42,
          right: 42,
          borderBottom: rule,
          paddingBottom: 11,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        <Svg width={26} height={26} viewBox="0 0 44 44">
          <Rect width={44} height={44} rx={13} ry={13} fill="#1166e8" />
          <Path
            d="M9 16 L15 30 L22 14 L29 30 L35 16"
            stroke="white"
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </Svg>
        <Text style={{ ...bold, fontSize: 14, marginLeft: 9, flex: 1 }}>Workforce</Text>
        <View style={{ textAlign: 'right' }}>
          <Text style={{ ...bold, fontSize: 9 }}>COMPLETED WORK ORDER</Text>
          <Text style={caption}>{r.reference}</Text>
        </View>
      </View>
      <View
        fixed
        style={{
          position: 'absolute',
          bottom: 25,
          left: 42,
          right: 42,
          borderTop: rule,
          paddingTop: 8,
          flexDirection: 'row',
          ...caption,
        }}
      >
        <Text style={{ flex: 1 }}>Generated {r.generated}</Text>
        <Text
          style={{ width: 70, textAlign: 'right' }}
          render={({ pageNumber, totalPages }) => pageNumber + ' / ' + totalPages}
        />
      </View>
    </>
  );
}
function Heading({ title }: { title: string }) {
  return (
    <Text
      minPresenceAhead={54}
      style={{
        ...bold,
        fontSize: 12,
        borderTop: rule,
        paddingTop: 9,
        marginTop: 12,
        marginBottom: 7,
      }}
    >
      {title}
    </Text>
  );
}
function Grid({ items }: { items: Report['details'] }) {
  return [items.slice(0, 3), items.slice(3)].map((row, i) => (
    <View wrap={false} key={i} style={{ flexDirection: 'row', marginBottom: 8 }}>
      {row.map(([label, value]) => (
        <View key={label} style={{ width: '33.33%', paddingRight: 9 }}>
          <Text style={caption}>{label}</Text>
          <Text style={bold}>{value}</Text>
        </View>
      ))}
    </View>
  ));
}
function Answer({ row, file }: { row: Report['responses'][number]; file?: Prepared }) {
  const wide =
    row.answer.length > 220 ||
    row.comment.length > 200 ||
    row.label.length > 65 ||
    /[\r\n]/.test(row.answer + row.comment);
  const value = file
    ? file.ref + '  /  ' + row.answer + (file.warning ? '  •  ' + file.warning : '')
    : row.answer;
  return (
    <View
      wrap={wide}
      style={{ borderBottom: rule, paddingVertical: 7, flexDirection: wide ? 'column' : 'row' }}
    >
      <Text
        minPresenceAhead={wide ? 22 : 0}
        style={{
          ...bold,
          fontSize: 9,
          width: wide ? '100%' : '33%',
          paddingRight: 10,
          marginBottom: wide ? 4 : 0,
        }}
      >
        {row.label}
      </Text>
      <View style={{ width: wide ? '100%' : '67%' }}>
        <Text>{value}</Text>
        {row.comment.trim() && (
          <Text style={{ ...caption, marginTop: 4 }}>Reviewer: {row.comment}</Text>
        )}
      </View>
    </View>
  );
}
function Register({ files }: { files: Prepared[] }) {
  return (
    <>
      <Heading title="Embedded files" />
      {files.map((f) => (
        <View
          wrap={false}
          key={f.ref}
          style={{ borderBottom: rule, paddingVertical: 5, flexDirection: 'row' }}
        >
          <Text style={{ ...bold, width: 33 }}>{f.ref}</Text>
          <View style={{ flex: 1 }}>
            <Text style={bold}>{f.name}</Text>
            <Text style={caption}>
              {f.label} | {f.warning || 'Original embedded'}
            </Text>
            <Text style={caption}>Uploaded by {f.uploaded}</Text>
          </View>
          <Text style={{ width: 80, textAlign: 'right' }}>
            {Math.ceil(f.bytes.length / 1024)} KiB
          </Text>
        </View>
      ))}
      <Text style={{ ...caption, marginTop: 8 }}>
        Save this PDF and use the Attachments panel in a compatible reader to extract the originals.
        Some viewers hide attachments. Files may include private metadata. Open only trusted files.
      </Text>
    </>
  );
}
function Body({ r, files }: { r: Report; files: Prepared[] }) {
  const images = files.filter((f) => f.preview);
  return (
    <Document author="Workforce" title={r.reference + ' - Completed work order'}>
      <Page size="A4" style={page}>
        <Frame r={r} />
        <Text style={{ ...bold, fontSize: 22 }}>{r.title}</Text>
        <Text style={{ color: muted, marginVertical: 6 }}>
          Final approved submission {r.number}
        </Text>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <Text style={bold}>Completed {r.completed}</Text>
          <Text
            style={{
              ...bold,
              fontSize: 9,
              backgroundColor: '#e8f5ed',
              color: '#116740',
              borderRadius: 4,
              paddingHorizontal: 14,
              paddingVertical: 4,
            }}
          >
            COMPLETED
          </Text>
        </View>
        <Heading title="Work order details" />
        <Grid items={r.details} />
        {r.instructions && (
          <>
            <Text minPresenceAhead={20} style={caption}>
              Work instructions
            </Text>
            <Text>{r.instructions}</Text>
          </>
        )}
        <Heading title="Execution and approval" />
        <Grid items={r.execution} />
        <Text minPresenceAhead={20} style={caption}>
          Review remarks
        </Text>
        <Text>{r.remarks.trim() ? r.remarks : 'No remarks recorded'}</Text>
        {r.notes.map((note) => (
          <Text key={note} style={{ ...caption, marginTop: 4 }}>
            {note}
          </Text>
        ))}
        <Heading title="Approved responses" />
        {r.responses.map((row, i) => (
          <Answer key={i} row={row} file={files.find((f) => f.ref === row.ref)} />
        ))}
        {!files.length ? (
          <Text style={{ ...caption, marginTop: 8 }}>No evidence submitted</Text>
        ) : (
          !images.length && <Register files={files} />
        )}
      </Page>
      {images.map((f, i) => (
        <Page size="A4" style={page} key={f.ref}>
          <Frame r={r} />
          <View wrap={false}>
            <Text style={{ ...bold, fontSize: 19 }}>Supporting evidence</Text>
            <Text style={{ ...bold, fontSize: 12, marginVertical: 8 }}>
              {f.ref} / {f.label}
            </Text>
            <Image
              src={f.preview!}
              style={{ width: 511, maxHeight: 490, objectFit: 'contain', border: rule, padding: 3 }}
            />
            <Text style={{ ...bold, marginTop: 4, fontSize: 9 }}>{f.name}</Text>
            <Text style={caption}>
              {f.dimensions} | Original embedded | Uploaded by {f.uploaded}
            </Text>
          </View>
          {i === images.length - 1 && <Register files={files} />}
        </Page>
      ))}
    </Document>
  );
}
export async function render(r: Report, files: Prepared[]) {
  // Reject unrepresentable text before a missing glyph can change a reading or a name.
  const text = JSON.stringify({ ...r, files: files.map((f) => [f.name, f.label, f.uploaded]) });
  for (const fontWeight of [400, 700]) {
    const descriptor = { fontFamily: 'Noto', fontWeight };
    await Font.load(descriptor);
    const font = Font.getFont(descriptor).data!;
    for (const c of new Set(text)) {
      if (!font.hasGlyphForCodePoint(c.codePointAt(0)!))
        throw new ReportError(
          'The report font cannot display character U+' +
            c.codePointAt(0)!.toString(16).toUpperCase() +
            '.',
        );
    }
  }
  return renderToBuffer(<Body r={r} files={files} />);
}
