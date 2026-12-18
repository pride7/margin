// MathJax 封装：TeX → 独立 SVG 字符串。体积较大，由 formula.ts 按需动态导入。
import { mathjax } from "@mathjax/src/js/mathjax.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import { SVG } from "@mathjax/src/js/output/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/js/svg.js";
import { MathJaxMhchemFontExtension } from "@mathjax/mathjax-mhchem-font-extension/js/svg.js";

import "@mathjax/src/js/input/tex/base/BaseConfiguration.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import "@mathjax/src/js/input/tex/amscd/AmsCdConfiguration.js";
import "@mathjax/src/js/input/tex/bbm/BbmConfiguration.js";
import "@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "@mathjax/src/js/input/tex/braket/BraketConfiguration.js";
import "@mathjax/src/js/input/tex/cancel/CancelConfiguration.js";
import "@mathjax/src/js/input/tex/cases/CasesConfiguration.js";
import "@mathjax/src/js/input/tex/centernot/CenternotConfiguration.js";
import "@mathjax/src/js/input/tex/color/ColorConfiguration.js";
import "@mathjax/src/js/input/tex/dsfont/DsfontConfiguration.js";
import "@mathjax/src/js/input/tex/empheq/EmpheqConfiguration.js";
import "@mathjax/src/js/input/tex/enclose/EncloseConfiguration.js";
import "@mathjax/src/js/input/tex/extpfeil/ExtpfeilConfiguration.js";
import "@mathjax/src/js/input/tex/gensymb/GensymbConfiguration.js";
import "@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "@mathjax/src/js/input/tex/mhchem/MhchemConfiguration.js";
import "@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js";
import "@mathjax/src/js/input/tex/physics/PhysicsConfiguration.js";
import "@mathjax/src/js/input/tex/textcomp/TextcompConfiguration.js";
import "@mathjax/src/js/input/tex/textmacros/TextMacrosConfiguration.js";
import "@mathjax/src/js/input/tex/unicode/UnicodeConfiguration.js";
import "@mathjax/src/js/input/tex/units/UnitsConfiguration.js";
import "@mathjax/src/js/input/tex/upgreek/UpgreekConfiguration.js";

const PACKAGES = [
  "base", "ams", "amscd", "bbm", "boldsymbol", "braket", "cancel", "cases", "centernot",
  "color", "dsfont", "empheq", "enclose", "extpfeil", "gensymb", "mathtools", "mhchem",
  "newcommand", "physics", "textcomp", "textmacros", "unicode", "units", "upgreek",
];

// 黑板粗体、花体等不常用字形在 MathJax 里是按需加载的。用 Vite 把它们打成本地分块，离线也能用。
const DYNAMIC_FONT_DIR = "/node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/";
const dynamicFonts = import.meta.glob("/node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js");
mathjax.asyncLoad = (name: string) => {
  const file = name.replace(/^.*\/dynamic\//, "").replace(/(\.js)?$/, ".js");
  const load = dynamicFonts[DYNAMIC_FONT_DIR + file];
  return load ? load() : Promise.reject(new Error(`找不到 MathJax 字体文件：${name}`));
};

// \ce{} 里的化学箭头、键线是私有码位字形，在单独的字体扩展包里
MathJaxNewcmFont.addExtension(MathJaxMhchemFontExtension);

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const doc = mathjax.document("", {
  InputJax: new TeX({
    packages: PACKAGES,
    // 默认会把错误渲染成红字公式；这里改为抛出，由编辑框显示错误信息
    formatError: (_jax: unknown, error: Error) => {
      throw error;
    },
  }),
  // local：字形路径写在每个 SVG 自己的 <defs> 里，SVG 可以单独作为图片使用
  OutputJax: new SVG({ fontData: MathJaxNewcmFont, fontCache: "local" }),
});

/** 把 TeX 转成独立的 SVG 字符串（尺寸单位是 ex，viewBox 里 1000 = 1em）。语法错误时抛出异常 */
export async function texToSvg(latex: string, display: boolean): Promise<string> {
  const node = await doc.convertPromise(latex, { display });
  return adaptor.innerHTML(node);
}
