package com.voicemate.app;

import org.json.JSONArray;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import javax.xml.parsers.DocumentBuilderFactory;

/**
 * 本机电子表格解析 / 导出（纯离线，不联网）：
 * - .xlsx：ZIP + XML（共享字符串、内联字符串、合并单元格、空单元格）
 * - .xls ：OLE2 + BIFF8（SST/LABELSST/LABEL/RK/NUMBER/MULRK/公式缓存字符串/合并单元格；常见表格）
 * - .csv ：UTF-8 / GB18030 自动回退，逗号/制表符/分号分隔，支持引号与换行
 * - 导出：标准 .xlsx（inlineStr），可被本解析器再次智能导入
 * 解析在调用方后台线程执行；本类只做纯字节处理。
 */
public class SpreadsheetParser {
    private static final int MAX_ROWS = 20000;
    private static final int MAX_COLS = 200;

    public static String parseToJson(byte[] data, String filename) throws Exception {
        if (data == null || data.length == 0) throw new Exception("文件为空");
        List<List<String>> rows;
        if (data.length >= 4 && data[0] == 'P' && data[1] == 'K') {
            rows = parseXlsx(data);
        } else if (data.length >= 8 && (data[0] & 0xFF) == 0xD0 && (data[1] & 0xFF) == 0xCF && (data[2] & 0xFF) == 0x11 && (data[3] & 0xFF) == 0xE0) {
            rows = parseXls(data);
        } else {
            rows = parseCsv(data);
        }
        return rowsToJson(rows);
    }

    private static String rowsToJson(List<List<String>> rows) {
        JSONArray arr = new JSONArray();
        for (List<String> row : rows) {
            JSONArray r = new JSONArray();
            for (String s : row) r.put(s == null ? "" : s);
            arr.put(r);
        }
        return arr.toString();
    }

    /* ================= CSV ================= */
    private static Charset detectCsvCharset(byte[] data) {
        try {
            CharsetDecoder dec = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            dec.decode(ByteBuffer.wrap(data));
            return StandardCharsets.UTF_8;
        } catch (Exception e) {
            try { return Charset.forName("GB18030"); } catch (Exception ex) { return StandardCharsets.UTF_8; }
        }
    }
    private static List<List<String>> parseCsv(byte[] data) {
        Charset cs = detectCsvCharset(data);
        String text = new String(data, cs);
        if (text.length() > 0 && text.charAt(0) == '\uFEFF') text = text.substring(1);
        char delim = detectDelimiter(text);
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean inQuote = false;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (inQuote) {
                if (c == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') { cur.append('"'); i++; }
                    else inQuote = false;
                } else cur.append(c);
            } else if (c == '"') {
                inQuote = true;
            } else if (c == delim) {
                row.add(cur.toString()); cur.setLength(0);
            } else if (c == '\r' || c == '\n') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(cur.toString()); cur.setLength(0);
                if (!(row.size() == 1 && row.get(0).isEmpty())) rows.add(row);
                row = new ArrayList<>();
                if (rows.size() >= MAX_ROWS) break;
            } else {
                cur.append(c);
            }
        }
        if (cur.length() > 0 || !row.isEmpty()) {
            row.add(cur.toString());
            if (!(row.size() == 1 && row.get(0).isEmpty())) rows.add(row);
        }
        return trimRows(rows);
    }
    private static char detectDelimiter(String text) {
        int comma = 0, tab = 0, semi = 0; boolean quote = false;
        int lim = Math.min(text.length(), 50000);
        for (int i = 0; i < lim; i++) {
            char c = text.charAt(i);
            if (c == '"') quote = !quote;
            else if (!quote) {
                if (c == ',') comma++;
                else if (c == '\t') tab++;
                else if (c == ';') semi++;
            }
        }
        if (tab > comma && tab >= semi) return '\t';
        if (semi > comma && semi > tab) return ';';
        return ',';
    }

    /* ================= XLSX ================= */
    private static List<List<String>> parseXlsx(byte[] data) throws Exception {
        Map<String, byte[]> entries = new HashMap<>();
        ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(data));
        ZipEntry ze;
        long total = 0;
        while ((ze = zis.getNextEntry()) != null) {
            if (ze.isDirectory()) continue;
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = zis.read(buf)) > 0) {
                total += n;
                if (total > 60L * 1024 * 1024) throw new Exception("Excel 文件过大（解压后超过 60MB）");
                bos.write(buf, 0, n);
            }
            String name = ze.getName().replace('\\', '/');
            if (name.startsWith("/")) name = name.substring(1);
            entries.put(name, bos.toByteArray());
            zis.closeEntry();
        }
        zis.close();
        List<String> shared = new ArrayList<>();
        byte[] ss = entries.get("xl/sharedStrings.xml");
        if (ss != null) {
            Document doc = parseXml(ss);
            NodeList sis = doc.getElementsByTagName("si");
            for (int i = 0; i < sis.getLength(); i++) {
                Node si = sis.item(i);
                StringBuilder sb = new StringBuilder();
                collectText(si, sb);
                shared.add(sb.toString());
            }
        }
        String sheetPath = null;
        if (entries.containsKey("xl/worksheets/sheet1.xml")) sheetPath = "xl/worksheets/sheet1.xml";
        else {
            List<String> names = new ArrayList<>();
            for (String k : entries.keySet()) if (k.startsWith("xl/worksheets/") && k.endsWith(".xml")) names.add(k);
            Collections.sort(names);
            if (!names.isEmpty()) sheetPath = names.get(0);
        }
        if (sheetPath == null) throw new Exception("未找到工作表（xlsx）");
        Document doc = parseXml(entries.get(sheetPath));
        TreeMap<Integer, TreeMap<Integer, String>> grid = new TreeMap<>();
        NodeList rowNodes = doc.getElementsByTagName("row");
        int lastRow = 0;
        for (int ri = 0; ri < rowNodes.getLength(); ri++) {
            Node rn = rowNodes.item(ri);
            int rowIdx = lastRow + 1;
            if (rn instanceof Element) {
                String rAttr = ((Element) rn).getAttribute("r");
                if (rAttr != null && !rAttr.isEmpty()) {
                    try { rowIdx = Integer.parseInt(rAttr.replaceAll("[^0-9]", "")); } catch (Exception e) {}
                }
                lastRow = rowIdx;
                int autoCol = 0;
                NodeList cells = rn.getChildNodes();
                for (int ci = 0; ci < cells.getLength(); ci++) {
                    Node cn = cells.item(ci);
                    if (!(cn instanceof Element)) continue;
                    Element ce = (Element) cn;
                    if (!"c".equals(localName(ce))) continue;
                    String ref = ce.getAttribute("r");
                    int colIdx = autoCol;
                    if (ref != null && !ref.isEmpty()) {
                        int parsed = colIndexFromRef(ref);
                        if (parsed >= 0) { colIdx = parsed; autoCol = colIdx + 1; }
                    } else autoCol++;
                    if (colIdx < 0 || colIdx >= MAX_COLS) continue;
                    String type = ce.getAttribute("t");
                    String value = "";
                    if ("inlineStr".equals(type)) {
                        NodeList ts = ce.getElementsByTagName("t");
                        StringBuilder sb = new StringBuilder();
                        for (int k = 0; k < ts.getLength(); k++) sb.append(ts.item(k).getTextContent());
                        value = sb.toString();
                    } else {
                        NodeList vs = ce.getElementsByTagName("v");
                        String v = vs.getLength() > 0 ? vs.item(0).getTextContent() : "";
                        if ("s".equals(type)) {
                            try { int idx = Integer.parseInt(v.trim()); value = (idx >= 0 && idx < shared.size()) ? shared.get(idx) : ""; }
                            catch (Exception e) { value = ""; }
                        } else if ("b".equals(type)) value = "1".equals(v.trim()) ? "TRUE" : "FALSE";
                        else value = v;
                    }
                    if (value != null && !value.isEmpty()) setCell(grid, rowIdx, colIdx, value);
                }
            }
            if (rowIdx >= MAX_ROWS) break;
        }
        NodeList merges = doc.getElementsByTagName("mergeCell");
        for (int i = 0; i < merges.getLength(); i++) {
            Node mn = merges.item(i);
            if (!(mn instanceof Element)) continue;
            String ref = ((Element) mn).getAttribute("ref");
            int[] box = mergeBox(ref);
            if (box == null) continue;
            String val = getCell(grid, box[0], box[2]);
            if (val == null) continue;
            for (int r = box[0]; r <= box[1]; r++) {
                for (int c = box[2]; c <= box[3]; c++) setCell(grid, r, c, val);
            }
        }
        return gridToRows(grid);
    }
    private static Document parseXml(byte[] bytes) throws Exception {
        DocumentBuilderFactory dbf = DocumentBuilderFactory.newInstance();
        dbf.setNamespaceAware(false);
        try { dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true); } catch (Exception e) {}
        try { dbf.setFeature("http://xml.org/sax/features/external-general-entities", false); } catch (Exception e) {}
        try { dbf.setFeature("http://xml.org/sax/features/external-parameter-entities", false); } catch (Exception e) {}
        return dbf.newDocumentBuilder().parse(new ByteArrayInputStream(bytes));
    }
    private static String localName(Node n) {
        String s = n.getNodeName();
        int i = s.indexOf(':');
        return i >= 0 ? s.substring(i + 1) : s;
    }
    private static void collectText(Node n, StringBuilder out) {
        if (n == null) return;
        if (n.getNodeType() == Node.TEXT_NODE) { out.append(n.getNodeValue()); return; }
        if (n instanceof Element && "t".equals(localName(n))) { out.append(n.getTextContent()); return; }
        NodeList cs = n.getChildNodes();
        for (int i = 0; i < cs.getLength(); i++) collectText(cs.item(i), out);
    }
    private static int colIndexFromRef(String ref) {
        int col = 0, i = 0;
        while (i < ref.length()) {
            char c = Character.toUpperCase(ref.charAt(i));
            if (c >= 'A' && c <= 'Z') { col = col * 26 + (c - 'A' + 1); i++; }
            else break;
        }
        return col > 0 ? col - 1 : -1;
    }
    private static int rowIndexFromRef(String ref) {
        int i = 0;
        while (i < ref.length() && Character.isLetter(ref.charAt(i))) i++;
        try { return Integer.parseInt(ref.substring(i)); } catch (Exception e) { return -1; }
    }
    private static int[] mergeBox(String ref) {
        if (ref == null) return null;
        String[] parts = ref.split(":");
        if (parts.length != 2) return null;
        int c1 = colIndexFromRef(parts[0]), c2 = colIndexFromRef(parts[1]);
        int r1 = rowIndexFromRef(parts[0]), r2 = rowIndexFromRef(parts[1]);
        if (c1 < 0 || c2 < 0 || r1 < 1 || r2 < 1) return null;
        if (c2 < c1) { int t = c1; c1 = c2; c2 = t; }
        if (r2 < r1) { int t = r1; r1 = r2; r2 = t; }
        return new int[]{r1, r2, c1, c2};
    }
    private static void setCell(TreeMap<Integer, TreeMap<Integer, String>> grid, int row, int col, String val) {
        TreeMap<Integer, String> r = grid.get(row);
        if (r == null) { r = new TreeMap<>(); grid.put(row, r); }
        r.put(col, val == null ? "" : val);
    }
    private static String getCell(TreeMap<Integer, TreeMap<Integer, String>> grid, int row, int col) {
        TreeMap<Integer, String> r = grid.get(row);
        return r == null ? null : r.get(col);
    }
    private static List<List<String>> gridToRows(TreeMap<Integer, TreeMap<Integer, String>> grid) {
        List<List<String>> rows = new ArrayList<>();
        if (grid.isEmpty()) return rows;
        int minRow = grid.firstKey(), maxRow = grid.lastKey();
        for (int r = minRow; r <= maxRow && rows.size() < MAX_ROWS; r++) {
            TreeMap<Integer, String> rm = grid.get(r);
            List<String> row = new ArrayList<>();
            int maxCol = -1;
            if (rm != null) maxCol = rm.isEmpty() ? -1 : rm.lastKey();
            for (int c = 0; c <= Math.min(maxCol, MAX_COLS - 1); c++) row.add(rm != null && rm.get(c) != null ? rm.get(c) : "");
            rows.add(row);
        }
        return trimRows(rows);
    }
    private static List<List<String>> trimRows(List<List<String>> rows) {
        if (rows == null) return new ArrayList<>();
        int last = rows.size() - 1;
        while (last >= 0 && isEmptyRow(rows.get(last))) last--;
        if (last < rows.size() - 1) rows = new ArrayList<>(rows.subList(0, last + 1));
        for (List<String> row : rows) {
            int c = row.size() - 1;
            while (c >= 0 && (row.get(c) == null || row.get(c).isEmpty())) c--;
            if (c < row.size() - 1) row.subList(Math.max(0, c + 1), row.size()).clear();
        }
        return rows;
    }
    private static boolean isEmptyRow(List<String> row) {
        if (row == null) return true;
        for (String s : row) if (s != null && !s.isEmpty()) return false;
        return true;
    }

    /* ================= XLS (OLE2 + BIFF8) ================= */
    private static List<List<String>> parseXls(byte[] data) throws Exception {
        byte[] stream = extractOleWorkbook(data);
        List<BiffRecord> recs = readRecords(stream);
        List<String> shared = new ArrayList<>();
        List<int[]> sheets = new ArrayList<>();
        for (int i = 0; i < recs.size(); i++) {
            BiffRecord r = recs.get(i);
            if (r.id == 0x00FC) {
                List<byte[]> chunks = new ArrayList<>();
                chunks.add(r.data);
                int j = i + 1;
                while (j < recs.size() && recs.get(j).id == 0x003C) { chunks.add(recs.get(j).data); j++; }
                try { shared = parseSst(chunks); } catch (Exception e) { /* 继续其他记录 */ }
            } else if (r.id == 0x0085) {
                if (r.data.length >= 8) {
                    int pos = (int) u32(r.data, 0);
                    int type = r.data[5] & 0xFF;
                    int cch = r.data[6] & 0xFF;
                    int flags = r.data[7] & 0xFF;
                    int start = 8;
                    String name;
                    if ((flags & 1) != 0 && start + cch * 2 <= r.data.length) {
                        name = new String(r.data, start, cch * 2, StandardCharsets.UTF_16LE);
                    } else {
                        name = new String(r.data, start, Math.min(cch, r.data.length - start), StandardCharsets.ISO_8859_1);
                    }
                    sheets.add(new int[]{pos, type, i});
                }
            }
        }
        if (sheets.isEmpty()) throw new Exception("未找到工作表（xls）");
        Collections.sort(sheets, new Comparator<int[]>() {
            @Override public int compare(int[] a, int[] b) { return Integer.compare(a[0], b[0]); }
        });
        int[] chosen = sheets.get(0);
        for (int[] sh : sheets) if (sh[1] == 0) { chosen = sh; break; }
        TreeMap<Integer, TreeMap<Integer, String>> grid = new TreeMap<>();
        List<int[]> merges = new ArrayList<>();
        int pendingRow = -1, pendingCol = -1;
        boolean started = false;
        for (int idx = 0; idx < recs.size(); idx++) {
            BiffRecord r = recs.get(idx);
            if (r.offset < chosen[0]) continue;
            if (!started && r.id != 0x0809) { if (r.offset > chosen[0] + 4) continue; }
            if (r.id == 0x0809) { started = true; continue; }
            if (!started) continue;
            if (r.id == 0x000A) break;
            byte[] d = r.data;
            try {
                if (r.id == 0x00FD && d.length >= 10) { // LABELSST
                    int row = u16(d, 0), col = u16(d, 2), si = (int) u32(d, 6);
                    if (si >= 0 && si < shared.size()) setCell(grid, row + 1, col, shared.get(si));
                } else if (r.id == 0x0204 && d.length >= 8) { // LABEL
                    int row = u16(d, 0), col = u16(d, 2);
                    String s = parseBiffString(d, 6);
                    setCell(grid, row + 1, col, s);
                } else if (r.id == 0x027E && d.length >= 10) { // RK
                    int row = u16(d, 0), col = u16(d, 2);
                    setCell(grid, row + 1, col, formatRk((int) u32(d, 6)));
                } else if (r.id == 0x00BD && d.length >= 8) { // MULRK
                    int row = u16(d, 0), colFirst = u16(d, 2), colLast = u16(d, d.length - 2);
                    int pos = 4;
                    for (int c = colFirst; c <= colLast && pos + 6 <= d.length - 2; c++, pos += 6) {
                        setCell(grid, row + 1, c, formatRk((int) u32(d, pos + 2)));
                    }
                } else if (r.id == 0x0203 && d.length >= 14) { // NUMBER
                    int row = u16(d, 0), col = u16(d, 2);
                    double v = Double.longBitsToDouble(u64(d, 6));
                    setCell(grid, row + 1, col, formatNumber(v));
                } else if (r.id == 0x0006 && d.length >= 14) { // FORMULA
                    int row = u16(d, 0), col = u16(d, 2);
                    boolean strResult = (d.length >= 14 && (d[12] & 0xFF) == 0xFF && (d[13] & 0xFF) == 0xFF);
                    if (strResult) { pendingRow = row + 1; pendingCol = col; }
                    else {
                        double v = Double.longBitsToDouble(u64(d, 6));
                        setCell(grid, row + 1, col, formatNumber(v));
                    }
                } else if (r.id == 0x0207) { // STRING
                    if (pendingRow >= 1) setCell(grid, pendingRow, pendingCol, parseBiffString(d, 0));
                    pendingRow = -1; pendingCol = -1;
                } else if (r.id == 0x0205 && d.length >= 8) { // BOOLERR
                    int row = u16(d, 0), col = u16(d, 2);
                    int b = d[6] & 0xFF, err = d[7] & 0xFF;
                    setCell(grid, row + 1, col, err != 0 ? "ERROR" : (b != 0 ? "TRUE" : "FALSE"));
                } else if (r.id == 0x00E5 && d.length >= 2) { // MERGEDCELLS
                    int count = u16(d, 0), pos = 2;
                    for (int k = 0; k < count && pos + 8 <= d.length; k++, pos += 8) {
                        int r1 = u16(d, pos), r2 = u16(d, pos + 2), c1 = u16(d, pos + 4), c2 = u16(d, pos + 6);
                        merges.add(new int[]{r1 + 1, r2 + 1, c1, c2});
                    }
                }
            } catch (Exception e) { /* 单条坏记录跳过 */ }
        }
        for (int[] box : merges) {
            String val = getCell(grid, box[0], box[2]);
            if (val == null) continue;
            for (int r = box[0]; r <= box[1]; r++) for (int c = box[2]; c <= box[3]; c++) setCell(grid, r, c, val);
        }
        return gridToRows(grid);
    }
    private static String parseBiffString(byte[] d, int off) {
        if (off + 3 > d.length) return "";
        int cch = u16(d, off); int flags = d[off + 2] & 0xFF; int pos = off + 3;
        boolean high = (flags & 1) != 0;
        boolean rich = (flags & 8) != 0;
        boolean ext = (flags & 4) != 0;
        int runs = 0, extSize = 0;
        if (rich && pos + 2 <= d.length) { runs = u16(d, pos); pos += 2; }
        if (ext && pos + 4 <= d.length) { extSize = (int) u32(d, pos); pos += 4; }
        StringBuilder sb = new StringBuilder();
        if (high) {
            int bytes = Math.min(cch * 2, Math.max(0, d.length - pos));
            if (bytes >= 2) sb.append(new String(d, pos, bytes - (bytes % 2), StandardCharsets.UTF_16LE));
            pos += bytes;
        } else {
            int bytes = Math.min(cch, Math.max(0, d.length - pos));
            for (int i = 0; i < bytes; i++) sb.append((char) (d[pos + i] & 0xFF));
            pos += bytes;
        }
        return sb.toString();
    }
    private static List<String> parseSst(List<byte[]> chunks) {
        List<String> out = new ArrayList<>();
        SstReader r = new SstReader(chunks);
        int total = r.readU32();
        int unique = r.readU32();
        for (int i = 0; i < unique && i < 200000; i++) {
            int cch = r.readU16();
            if (cch < 0) break;
            int flags = r.readByte();
            if (flags < 0) break;
            boolean high = (flags & 1) != 0;
            boolean rich = (flags & 8) != 0;
            boolean ext = (flags & 4) != 0;
            int runs = 0, extSize = 0;
            if (rich) runs = r.readU16();
            if (ext) extSize = r.readU32();
            if (runs < 0) runs = 0;
            if (extSize < 0) extSize = 0;
            String s = r.readChars(cch, high);
            r.skip(runs * 4 + extSize);
            out.add(s);
        }
        return out;
    }
    private static String formatRk(int rk) {
        boolean isInt = (rk & 1) != 0;
        boolean div100 = (rk & 2) != 0;
        if (isInt) {
            int v = rk >> 2;
            if (div100) return formatNumber(v / 100.0);
            return Integer.toString(v);
        }
        long bits = ((long) rk & 0xFFFFFFFCL) << 32;
        double d = Double.longBitsToDouble(bits);
        if (div100) d /= 100.0;
        return formatNumber(d);
    }
    private static String formatNumber(double d) {
        if (Double.isNaN(d) || Double.isInfinite(d)) return "";
        if (Math.abs(d) < 1e15 && d == Math.rint(d)) return Long.toString((long) d);
        try {
            BigDecimal bd = BigDecimal.valueOf(d).stripTrailingZeros();
            return bd.toPlainString();
        } catch (Exception e) { return Double.toString(d); }
    }

    private static class BiffRecord {
        int id, offset; byte[] data;
        BiffRecord(int id, int offset, byte[] data) { this.id = id; this.offset = offset; this.data = data; }
    }
    private static List<BiffRecord> readRecords(byte[] s) {
        List<BiffRecord> out = new ArrayList<>();
        int pos = 0;
        while (pos + 4 <= s.length) {
            int id = u16(s, pos), len = u16(s, pos + 2);
            if (pos + 4 + len > s.length) len = Math.max(0, s.length - pos - 4);
            byte[] d = Arrays.copyOfRange(s, pos + 4, pos + 4 + len);
            out.add(new BiffRecord(id, pos, d));
            pos += 4 + len;
        }
        return out;
    }
    private static class SstReader {
        List<byte[]> chunks; int ci = 0, pos = 0; boolean high = false;
        SstReader(List<byte[]> chunks) { this.chunks = chunks; }
        private boolean ensure() {
            while (ci < chunks.size()) {
                if (pos < chunks.get(ci).length) return true;
                ci++; pos = 0;
                if (ci < chunks.size()) {
                    byte[] c = chunks.get(ci);
                    if (c.length > 0) { high = (c[0] & 1) != 0; pos = 1; }
                }
            }
            return false;
        }
        int readByte() { if (!ensure()) return -1; return chunks.get(ci)[pos++] & 0xFF; }
        int readU16() { int a = readByte(); if (a < 0) return -1; int b = readByte(); if (b < 0) return -1; return a | (b << 8); }
        int readU32() { int a = readU16(); int b = readU16(); if (a < 0 || b < 0) return -1; return a | (b << 16); }
        String readChars(int cch, boolean startHigh) {
            StringBuilder sb = new StringBuilder();
            high = startHigh;
            for (int i = 0; i < cch; i++) {
                if (!ensureDataForChar()) break;
                byte[] c = chunks.get(ci);
                if (high) {
                    if (pos + 1 >= c.length) { // 不太常见的跨记录字符，跳过边界
                        int lo = c[pos++] & 0xFF;
                        if (!advanceChunkForData()) { sb.append((char) lo); break; }
                        c = chunks.get(ci);
                        int hi = c[pos++] & 0xFF;
                        sb.append((char) (lo | (hi << 8)));
                    } else {
                        int lo = c[pos++] & 0xFF;
                        int hi = c[pos++] & 0xFF;
                        sb.append((char) (lo | (hi << 8)));
                    }
                } else {
                    sb.append((char) (c[pos++] & 0xFF));
                }
            }
            return sb.toString();
        }
        private boolean ensureDataForChar() {
            while (ci < chunks.size() && pos >= chunks.get(ci).length) {
                ci++; pos = 0;
                if (ci < chunks.size()) {
                    byte[] c = chunks.get(ci);
                    if (c.length > 0) { high = (c[0] & 1) != 0; pos = 1; }
                }
            }
            return ci < chunks.size();
        }
        private boolean advanceChunkForData() {
            ci++; pos = 0;
            if (ci >= chunks.size()) return false;
            byte[] c = chunks.get(ci);
            if (c.length > 0) { high = (c[0] & 1) != 0; pos = 1; }
            return true;
        }
        void skip(int n) {
            for (int i = 0; i < n && ensure(); i++) pos++;
        }
    }

    private static byte[] extractOleWorkbook(byte[] d) throws Exception {
        if (d.length < 512) throw new Exception("xls 文件过小");
        int sectorShift = u16(d, 0x1E); int sectorSize = 1 << sectorShift;
        int miniShift = u16(d, 0x20); int miniSize = 1 << miniShift;
        int numFat = (int) u32(d, 0x2C);
        int firstDir = (int) u32(d, 0x30);
        int miniCutoff = (int) u32(d, 0x38);
        int firstMiniFat = (int) u32(d, 0x3C);
        int firstDifat = (int) u32(d, 0x44);
        int numDifat = (int) u32(d, 0x48);
        List<Integer> fatSectors = new ArrayList<>();
        for (int i = 0; i < 109; i++) {
            int id = (int) u32(d, 0x4C + i * 4);
            if (id >= 0 && id != 0xFFFFFFFE && id != 0xFFFFFFFF) fatSectors.add(id);
        }
        int difat = firstDifat;
        for (int n = 0; n < numDifat && difat >= 0 && difat != 0xFFFFFFFE && difat != 0xFFFFFFFF; n++) {
            byte[] sec = sector(d, sectorSize, difat);
            int count = sectorSize / 4 - 1;
            for (int i = 0; i < count; i++) {
                int id = (int) u32(sec, i * 4);
                if (id >= 0 && id != 0xFFFFFFFE && id != 0xFFFFFFFF) fatSectors.add(id);
            }
            difat = (int) u32(sec, count * 4);
        }
        if (fatSectors.isEmpty()) throw new Exception("xls FAT 缺失");
        int[] fat = new int[fatSectors.size() * sectorSize / 4];
        int fi = 0;
        for (int sid : fatSectors) {
            byte[] sec = sector(d, sectorSize, sid);
            for (int i = 0; i + 4 <= sec.length; i += 4) fat[fi++] = (int) u32(sec, i);
        }
        byte[] dir = readChain(d, sectorSize, fat, firstDir, -1);
        if (dir == null) throw new Exception("xls 目录缺失");
        DirEntry root = null, workbook = null;
        for (int off = 0; off + 128 <= dir.length; off += 128) {
            int nameLen = u16(dir, off + 0x40);
            int type = dir[off + 0x42] & 0xFF;
            if (type == 0) continue;
            if (nameLen < 2 || nameLen > 64) nameLen = 2;
            String name = new String(dir, off, nameLen - 2, StandardCharsets.UTF_16LE);
            int start = (int) u32(dir, off + 0x74);
            long size = ((long) (u32(dir, off + 0x78)) & 0xFFFFFFFFL) | (((long) (u32(dir, off + 0x7C))) << 32);
            DirEntry e = new DirEntry(name, type, start, size);
            if (type == 5) root = e;
            if (type == 2 && ("Workbook".equalsIgnoreCase(name) || "Book".equalsIgnoreCase(name))) workbook = e;
        }
        if (workbook == null) throw new Exception("xls 中没有 Workbook 流");
        byte[] wb;
        if (workbook.size < miniCutoff && root != null) {
            byte[] miniStream = readChain(d, sectorSize, fat, root.start, root.size);
            byte[] miniFatBytes = readChain(d, sectorSize, fat, firstMiniFat, -1);
            if (miniStream == null || miniFatBytes == null) throw new Exception("xls 迷你流缺失");
            int[] miniFat = new int[miniFatBytes.length / 4];
            for (int i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat[i / 4] = (int) u32(miniFatBytes, i);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int sid = workbook.start;
            int guard = 0;
            while (sid >= 0 && sid != 0xFFFFFFFE && sid != 0xFFFFFFFF && guard++ < 100000) {
                int off = sid * miniSize;
                if (off < 0 || off >= miniStream.length) break;
                int len = Math.min(miniSize, miniStream.length - off);
                bos.write(miniStream, off, len);
                if (sid >= miniFat.length) break;
                sid = miniFat[sid];
            }
            wb = bos.toByteArray();
        } else {
            wb = readChain(d, sectorSize, fat, workbook.start, workbook.size);
        }
        if (wb == null || wb.length == 0) throw new Exception("xls Workbook 流为空");
        if (workbook.size > 0 && wb.length > workbook.size) wb = Arrays.copyOf(wb, (int) Math.min(wb.length, workbook.size));
        return wb;
    }
    private static class DirEntry {
        String name; int type, start; long size;
        DirEntry(String n, int t, int s, long z) { name = n; type = t; start = s; size = z; }
    }
    private static byte[] sector(byte[] d, int sectorSize, int id) {
        int off = (id + 1) * sectorSize;
        if (off < 0 || off + sectorSize > d.length) {
            if (off < 0 || off >= d.length) return new byte[0];
            return Arrays.copyOfRange(d, off, d.length);
        }
        return Arrays.copyOfRange(d, off, off + sectorSize);
    }
    private static byte[] readChain(byte[] d, int sectorSize, int[] fat, int start, long size) {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int sid = start;
        int guard = 0;
        while (sid >= 0 && sid != 0xFFFFFFFE && sid != 0xFFFFFFFF && guard++ < 200000) {
            byte[] sec = sector(d, sectorSize, sid);
            if (sec.length == 0) break;
            bos.write(sec, 0, sec.length);
            if (size > 0 && bos.size() >= size) break;
            if (sid >= fat.length) break;
            sid = fat[sid];
        }
        byte[] all = bos.toByteArray();
        if (size > 0 && all.length > size) return Arrays.copyOf(all, (int) size);
        return all;
    }

    private static int u16(byte[] d, int o) {
        if (o < 0 || o + 2 > d.length) return 0;
        return (d[o] & 0xFF) | ((d[o + 1] & 0xFF) << 8);
    }
    private static long u32(byte[] d, int o) {
        if (o < 0 || o + 4 > d.length) return 0;
        return ((long) (d[o] & 0xFF)) | ((long) (d[o + 1] & 0xFF) << 8) | ((long) (d[o + 2] & 0xFF) << 16) | ((long) (d[o + 3] & 0xFF) << 24);
    }
    private static long u64(byte[] d, int o) {
        return u32(d, o) | (u32(d, o + 4) << 32);
    }

    /* ================= 导出 XLSX ================= */
    public static byte[] writeXlsx(JSONArray rows) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        ZipOutputStream zos = new ZipOutputStream(bos);
        zos.putNextEntry(new ZipEntry("[Content_Types].xml"));
        write(zos, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">" +
            "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>" +
            "<Default Extension=\"xml\" ContentType=\"application/xml\"/>" +
            "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>" +
            "<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>" +
            "</Types>");
        zos.closeEntry();
        zos.putNextEntry(new ZipEntry("_rels/.rels"));
        write(zos, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
            "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>" +
            "</Relationships>");
        zos.closeEntry();
        zos.putNextEntry(new ZipEntry("xl/workbook.xml"));
        write(zos, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">" +
            "<sheets><sheet name=\"时间线\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>");
        zos.closeEntry();
        zos.putNextEntry(new ZipEntry("xl/_rels/workbook.xml.rels"));
        write(zos, "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>" +
            "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" +
            "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>" +
            "</Relationships>");
        zos.closeEntry();
        StringBuilder sheet = new StringBuilder();
        sheet.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        sheet.append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
        for (int r = 0; r < rows.length(); r++) {
            JSONArray row = rows.optJSONArray(r);
            if (row == null) continue;
            boolean any = false;
            StringBuilder rowXml = new StringBuilder();
            for (int c = 0; c < row.length(); c++) {
                String v = row.optString(c, "");
                if (v == null || v.isEmpty()) continue;
                any = true;
                rowXml.append("<c r=\"").append(colName(c)).append(r + 1).append("\" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                    .append(escapeXml(v)).append("</t></is></c>");
            }
            if (any) sheet.append("<row r=\"").append(r + 1).append("\">").append(rowXml).append("</row>");
        }
        sheet.append("</sheetData></worksheet>");
        zos.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
        write(zos, sheet.toString());
        zos.closeEntry();
        zos.close();
        return bos.toByteArray();
    }
    private static void write(ZipOutputStream zos, String s) throws IOException {
        zos.write(s.getBytes(StandardCharsets.UTF_8));
    }
    private static String colName(int idx) {
        StringBuilder sb = new StringBuilder();
        int n = idx + 1;
        while (n > 0) {
            int rem = (n - 1) % 26;
            sb.insert(0, (char) ('A' + rem));
            n = (n - 1) / 26;
        }
        return sb.toString();
    }
    private static String escapeXml(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&': sb.append("&amp;"); break;
                case '<': sb.append("&lt;"); break;
                case '>': sb.append("&gt;"); break;
                case '"': sb.append("&quot;"); break;
                case '\'': sb.append("&apos;"); break;
                default:
                    if (c >= 0x20 || c == '\n' || c == '\r' || c == '\t') sb.append(c);
            }
        }
        return sb.toString();
    }
}
