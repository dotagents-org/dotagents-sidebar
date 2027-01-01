# Writes media/icons.woff, the icon font of the status bar (it takes icons only from fonts):
#   accounts  U+E001  $(dotagents-accounts)  the two people of media/accounts.svg
#   claude    U+E002  $(dotagents-claude)    the Claude mark
#   openai    U+E003  $(dotagents-openai)    the OpenAI mark
# The two marks are LobeHub's (MIT), read from the paths in src/accounts/providers.js, so the panel
# and the status bar draw the same shape.
#   uv run --with fonttools --with skia-pathops python scripts/vscode-icon.py
import pathlib
import re
import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.svgLib.path import SVGPath, parse_path

ROOT = pathlib.Path(__file__).resolve().parent.parent


def accounts():
    # The file's lines, as outlines: 1.5 wide with round ends, its 16-unit box scaled to 24.
    svg = SVGPath(str(ROOT / "media" / "accounts.svg"), transform=(1.5, 0, 0, 1.5, 0, 0))
    path = pathops.Path()
    svg.draw(path.getPen())
    path.stroke(1.5 * 1.5, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    path.convertConicsToQuads(0.01)
    path.simplify(fix_winding=True)
    return path


def mark(name):
    # A filled path of the 24-unit box, drawn with the even-odd rule: simplify turns it into
    # contours the font's non-zero rule fills the same way.
    d = re.search(rf'const {name} = "([^"]+)"', (ROOT / "src" / "accounts" / "providers.js").read_text()).group(1)
    path = pathops.Path()
    parse_path(d, path.getPen())
    path.fillType = pathops.FillType.EVEN_ODD
    path.simplify(fix_winding=True)
    return path


UPM = 1000
S = UPM / 24


class Flip:
    # Font units: y up, the box from the baseline to the em's top.
    def __init__(self, out):
        self.out = out

    def moveTo(self, p):
        self.out.moveTo(self.t(p))

    def lineTo(self, p):
        self.out.lineTo(self.t(p))

    def curveTo(self, *ps):
        self.out.curveTo(*[self.t(p) for p in ps])

    def qCurveTo(self, *ps):
        self.out.qCurveTo(*[self.t(p) for p in ps])

    def closePath(self):
        self.out.closePath()

    def endPath(self):
        self.out.endPath()

    def t(self, p):
        return (round(p[0] * S), round((24 - p[1]) * S - 125))


def glyph(shape):
    pen = T2CharStringPen(UPM, None)
    shape.draw(Flip(pen))
    return pen.getCharString()


names = [".notdef", "accounts", "claude", "openai"]
charstrings = {".notdef": T2CharStringPen(UPM, None).getCharString(), "accounts": glyph(accounts()), "claude": glyph(mark("CLAUDE")), "openai": glyph(mark("OPENAI"))}

fb = FontBuilder(UPM, isTTF=False)
fb.setupGlyphOrder(names)
fb.setupCharacterMap({0xE001: "accounts", 0xE002: "claude", 0xE003: "openai"})
fb.setupCFF("dotagentsicons", {"FullName": "dotagents icons"}, charstrings, {})
fb.setupHorizontalMetrics({n: (UPM, 0) for n in names})
fb.setupHorizontalHeader(ascent=875, descent=-125)
fb.setupNameTable({"familyName": "dotagents icons", "styleName": "Regular"})
fb.setupOS2(sTypoAscender=875, sTypoDescender=-125, usWinAscent=875, usWinDescent=125)
fb.setupPost()
fb.font.flavor = "woff"
out = ROOT / "media" / "icons.woff"
fb.save(str(out))
print(out, out.stat().st_size, "bytes")
