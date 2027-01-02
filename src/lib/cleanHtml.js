const sanitizeHtml = require("sanitize-html");

/**
 * সংবাদের লেখা সংরক্ষণের আগে স্ক্রিপ্ট, onclick-জাতীয় কোড ও অচেনা iframe বাদ দেয়।
 * লেখা কোন অ্যাপ বা ঠিকানা থেকে এল তাতে কিছু যায় আসে না; সাজানো (রং, টেবিল, ছবি) যেমন আছে থাকে।
 */
// নিরীহ CSS মান: url(), স্ক্রিপ্ট বা বাইরের কিছু আনার উপায় নেই
const SAFE = /^(?!.*(?:url|expression|image-set|element|attr|var|env)\s*\()[#\w\s(),.%+*/'"-]+$/i;
const STYLE_NAMES = [
  "color", "opacity", "background", "background-color", "background-image", "background-size", "background-position", "background-repeat",
  "border", "border-color", "border-style", "border-width", "border-collapse", "border-spacing", "border-radius",
  ...["top", "right", "bottom", "left"].flatMap((s) => [`border-${s}`, `border-${s}-color`, `border-${s}-style`, `border-${s}-width`, `margin-${s}`, `padding-${s}`]),
  "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius", "box-shadow", "box-sizing",
  "margin", "padding", "width", "max-width", "min-width", "height", "max-height", "aspect-ratio", "object-fit", "overflow", "overflow-x",
  "font", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "word-spacing", "white-space", "word-break", "overflow-wrap",
  "text-align", "text-decoration", "text-decoration-line", "text-decoration-color", "text-decoration-style", "text-transform", "text-indent", "text-shadow",
  "vertical-align", "float", "clear", "list-style", "list-style-type", "list-style-position",
  "flex", "flex-direction", "flex-wrap", "flex-flow", "flex-grow", "flex-shrink", "flex-basis", "align-items", "align-self", "align-content",
  "justify-content", "justify-items", "justify-self", "gap", "row-gap", "column-gap", "order",
  "grid-template-columns", "grid-column", "grid-row", "columns", "column-count",
];
const STYLES = Object.fromEntries(STYLE_NAMES.map((name) => [name, [SAFE]]));
// লুকানো লেখা খোলার স্ক্রিপ্ট চলে না, তাই none রাখা হয় না
STYLES.display = [/^(block|inline|inline-block|flex|inline-flex|grid|inline-grid|table|table-row|table-cell|list-item)$/];

// ওয়েবসাইটের SafeHtml.jsx-এও একই নিয়ম
const OPTIONS = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    "img", "iframe", "span", "u", "s", "sub", "sup", "font", "center", "figure", "figcaption", "video", "source", "details", "summary",
  ],
  allowedAttributes: {
    "*": ["style", "class", "align", "dir", "title"],
    a: ["href", "name", "target", "rel"],
    img: ["src", "alt", "width", "height", "loading"],
    iframe: ["src", "width", "height", "allow", "allowfullscreen", "frameborder"],
    video: ["src", "controls", "width", "height", "poster"],
    source: ["src", "type"],
    td: ["colspan", "rowspan", "style"],
    th: ["colspan", "rowspan", "style"],
    font: ["color", "size", "face"],
    ol: ["start", "type"],
  },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https", "data"], iframe: ["https"] },
  allowedIframeHostnames: ["www.youtube.com", "youtube.com", "www.youtube-nocookie.com", "player.vimeo.com", "www.facebook.com", "drive.google.com"],
  allowedStyles: { "*": STYLES },
};

const cleanHtml = (html) => sanitizeHtml(String(html ?? ""), OPTIONS);

module.exports = cleanHtml;
