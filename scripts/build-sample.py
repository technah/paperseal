"""Rebuild public/sample.pdf with Python 3 and ReportLab 4.4.9."""

from pathlib import Path

from reportlab.lib.colors import HexColor, white
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "sample.pdf"
OUT.parent.mkdir(exist_ok=True)
W, H = A4
c = canvas.Canvas(str(OUT), pagesize=A4, pageCompression=1, invariant=1)
c.setTitle("Project approval | Botanica House")
c.setAuthor("Alder Studio (fictional sample)")
c.setSubject("Paperseal sample form")
c.setCreator("Paperseal")
INK = HexColor("#23362E")
GREY = HexColor("#506057")
MID = HexColor("#859088")
LINE = HexColor("#CAD1C9")
SAGE = HexColor("#EFF3EA")
FERN = HexColor("#48664E")
LIGHT = HexColor("#F8FAF6")
L, R = 49, W - 49


def rule(x1, y1, x2, y2, color=LINE, width=0.6):
    c.setStrokeColor(color)
    c.setLineWidth(width)
    c.line(x1, H - y1, x2, H - y2)


def box(x, y, w, h, fill, stroke=None):
    c.setFillColor(fill)
    c.setStrokeColor(stroke or fill)
    c.rect(x, H - y - h, w, h, fill=1, stroke=bool(stroke))


def text(x, y, value, size=11, font="Helvetica", color=INK, align="left"):
    c.setFillColor(color)
    c.setFont(font, size)
    if align == "right":
        c.drawRightString(x, H - y, value)
    else:
        c.drawString(x, H - y, value)


def small(x, y, value, color=GREY, size=8):
    t = c.beginText(x, H - y)
    t.setFont("Helvetica-Bold", size)
    t.setCharSpace(1.15)
    t.setFillColor(color)
    t.textOut(value)
    c.drawText(t)
    # Reinstate default character spacing for subsequent Canvas.drawString calls.
    t = c.beginText()
    t.setCharSpace(0)
    c.drawText(t)


def poly(points, color=FERN, width=0.8, fill=None, close=False):
    p = c.beginPath()
    p.moveTo(points[0][0], H - points[0][1])
    for x, y in points[1:]:
        p.lineTo(x, H - y)
    if close:
        p.close()
    c.setStrokeColor(color)
    c.setLineWidth(width)
    if fill is not None:
        c.setFillColor(fill)
    c.drawPath(p, stroke=1, fill=fill is not None)


def studio_mark(x, y):
    # Three interleaved gables produce a compact architectural monogram.
    for i in range(3):
        dx = 5 * i
        poly([(x + dx, y + 21), (x + dx, y + 9),
              (x + dx + 9, y + 1), (x + dx + 9, y + 21)],
             color=FERN, width=1.5)
    rule(x, y + 21, x + 19, y + 21, FERN, 1.5)


def common(page):
    studio_mark(L, 40)
    text(L + 30, 59, "Alder Studio", 22, "Times-Roman")
    text(R, 50, "ARCHITECTURE", 8, "Helvetica-Bold", FERN, "right")
    text(R, 62, "Project records", 9, color=GREY, align="right")
    rule(L, 81, R, 81)
    rule(L, 779, R, 779)
    text(L, 798, "Alder Studio", 10, "Times-Italic", GREY)
    text(L + 68, 798, "/   Botanica House", 8.5, color=GREY)
    text(R, 798, f"{page} / 2", 9, color=GREY, align="right")


def scene(x, y):
    # A bespoke axonometric garden pavilion, drawn as vector geometry.
    def point(u, v, z):
        return (x + 0.9 * u - 0.72 * v, y + 0.36 * u + 0.39 * v - z)

    def face(vertices, color, width=0.65, stroke=FERN):
        poly([point(*vertex) for vertex in vertices], stroke, width, color, True)

    def edge(a, b, color=FERN, width=0.6):
        poly([point(*a), point(*b)], color, width)

    grass = HexColor("#E0E8D9")
    shade = HexColor("#D6E1D0")
    roof = HexColor("#F6F8F1")
    timber = HexColor("#A3B39B")
    glass = HexColor("#E6EDE2")
    face([(-6,-5,0), (101,-5,0), (101,55,0), (-6,55,0)], grass, .48, timber)
    # Plinth and two glazed elevations.
    face([(0,0,3), (90,0,3), (90,45,3), (0,45,3)], roof)
    face([(0,45,3), (90,45,3), (90,45,0), (0,45,0)], shade)
    face([(90,0,3), (90,45,3), (90,45,0), (90,0,0)], grass)
    face([(4,41,4), (85,41,4), (85,41,31), (4,41,31)], glass)
    face([(85,2,4), (85,41,4), (85,41,31), (85,2,31)], shade)
    for u in range(10, 85, 10):
        edge((u,41,5), (u,41,30))
    for v in range(5, 41, 4):
        edge((85,v,5), (85,v,30), timber, .45)
    edge((4,41,9), (85,41,9))
    # Thin roof fascia and standing seams.
    face([(-2,-3,34), (93,-3,34), (93,48,34), (-2,48,34)], roof)
    for v in range(4, 48, 7):
        edge((-1,v,34), (92,v,34), timber, .4)
    face([(-2,48,34), (93,48,34), (93,48,31), (-2,48,31)], grass)
    face([(93,-3,34), (93,48,34), (93,48,31), (93,-3,31)], shade)
    # A low external stair, one tread per face.
    for v, z in [(45,2.7), (48,1.8), (51,0.9)]:
        face([(12,v,z), (43,v,z), (43,v+3,z), (12,v+3,z)], roof, .45)
    # Native grasses, foreground, offset so ink never meets the glazing.
    for gx, gy, size in [(-23,30,6), (-22,31,4), (47,51,5), (50,53,7), (56,50,4)]:
        for dx, dy in [(-.6,-.8), (-.2,-1.15), (.3,-1), (.75,-.62)]:
            poly([(x+gx, y+gy), (x+gx+dx*size, y+gy+dy*size)], timber, .55)


def section(y, number, title):
    text(L, y, number, 11, "Times-Italic", FERN)
    text(L + 26, y, title, 19, "Times-Roman")
    rule(L, y + 11, R, y + 11)


def field(name, tooltip, x, top, w, h, multiline=False):
    c.acroForm.textfield(
        name=name, tooltip=tooltip, x=x, y=H-top-h, width=w, height=h,
        borderColor=LINE, fillColor=LIGHT, textColor=INK,
        borderWidth=0.65, borderStyle="solid", fontName="Helvetica",
        fontSize=11, forceBorder=True, maxlen=1000 if multiline else 70,
        fieldFlags="multiline" if multiline else "",
    )


common(1)
small(L, 117, "CONCEPT DESIGN")
text(L, 165, "Project approval", 46, "Times-Roman")
text(L, 191, "Review the concept and record your approval below.", 12, color=GREY)
box(L, 216, R-L, 113, SAGE)
small(L+17, 242, "PROJECT", FERN, 7.5)
text(L+17, 272, "Botanica House", 25, "Times-Roman")
text(L+17, 298, "BH-024   /   Concept design   /   Revision B", 9, color=GREY)
scene(R-115, 266)

section(374, "01", "Design brief")
text(L, 409, "A single-storey garden residence arranged around a planted courtyard.", 11)
text(L, 427, "The concept pairs a shaded terrace with full-height glazing and timber screens.", 11)

section(476, "02", "Client approval")
text(L, 511, "Full name", 10, "Helvetica-Bold")
text(369, 511, "Date", 10, "Helvetica-Bold")
field("reviewer_name", "Full name of reviewer", L, 520, 299, 32)
field("review_date", "Date of review", 369, 520, R-369, 32)
c.acroForm.checkbox(
    name="design_approved", tooltip="I approve the concept design for Botanica House.",
    x=L, y=H-581-14, size=14, checked=False, buttonStyle="check",
    borderColor=MID, fillColor=white, textColor=FERN, borderWidth=0.7, forceBorder=True,
)
text(L+25, 592, "I approve the concept design for Botanica House.", 10.5)
text(L, 642, "Signature", 10, "Helvetica-Bold")
rule(L, 709, 348, 709, MID, 0.8)
text(L, 727, "Client or authorised representative", 9, color=GREY)
c.showPage()

common(2)
small(L, 117, "CONCEPT DESIGN")
text(L, 165, "Review notes", 46, "Times-Roman")
text(L, 191, "Use this page to record comments on the concept proposal.", 12, color=GREY)
section(247, "03", "Drawing register")
box(L, 269, R-L, 26, SAGE)
small(L+9, 286, "DRAWING", FERN, 7.5)
small(L+95, 286, "TITLE", FERN, 7.5)
small(R-80, 286, "REVISION", FERN, 7.5)
for i, (ref, title) in enumerate([
        ("BH-101", "Ground floor plan"),
        ("BH-102", "Courtyard elevations"),
        ("BH-103", "Terrace and screening study"),
]):
    y = 317 + 33*i
    text(L+9, y, ref, 10, color=GREY)
    text(L+95, y, title, 11)
    text(R-74, y, "B", 10)
    rule(L, y+11, R, y+11)
section(451, "04", "Client comments")
text(L, 486, "Review notes", 10, "Helvetica-Bold")
field("review_notes", "Client review notes", L, 497, R-L, 177, multiline=True)
text(L, 707, "Reference a drawing number when adding a comment.", 10, color=GREY)
c.save()
