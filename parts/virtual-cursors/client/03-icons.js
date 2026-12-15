/* Minimal monochrome 15px linear SVG icon kit aligned with DSH native sidebar primitives (pure ES5). */
var WB_ICON_PATHS = {
  preview: [
    { t: "rect", x: "3", y: "4", width: "18", height: "16", rx: "2.5" },
    { t: "line", x1: "3", y1: "9", x2: "21", y2: "9" },
    { t: "circle", cx: "6.5", cy: "6.5", r: "0.7" },
    { t: "circle", cx: "9.5", cy: "6.5", r: "0.7" },
  ],
  tasks: [
    { t: "rect", x: "3.5", y: "4", width: "17", height: "16", rx: "2.5" },
    { t: "path", d: "M7.5 9.5l1.6 1.6 3-3.2" },
    { t: "line", x1: "14", y1: "9.5", x2: "17", y2: "9.5" },
    { t: "line", x1: "7.5", y1: "15", x2: "17", y2: "15" },
  ],
  blueprint: [
    { t: "rect", x: "3.5", y: "3.5", width: "17", height: "17", rx: "2.5" },
    { t: "line", x1: "9.5", y1: "3.5", x2: "9.5", y2: "20.5" },
    { t: "line", x1: "9.5", y1: "11.5", x2: "20.5", y2: "11.5" },
  ],
  vault: [
    { t: "path", d: "M4.5 6.5A2 2 0 0 1 6.5 4.5H19v14.5H6.5a2 2 0 0 0-2 2V6.5z" },
    { t: "path", d: "M4.5 19a2 2 0 0 1 2-2H19" },
    { t: "line", x1: "8.5", y1: "9", x2: "15.5", y2: "9" },
  ],
  activity: [
    { t: "polyline", points: "3 12 7 12 9.5 6 14 18 16.5 12 21 12" },
  ],
  remote: [
    { t: "rect", x: "6.5", y: "2.5", width: "11", height: "19", rx: "2.5" },
    { t: "line", x1: "10.5", y1: "18", x2: "13.5", y2: "18" },
  ],
  bridge: [
    { t: "path", d: "M10 13a4 4 0 0 1 0-5.6l2.4-2.4a4 4 0 0 1 5.6 5.6L16.5 12" },
    { t: "path", d: "M14 11a4 4 0 0 1 0 5.6L11.6 19A4 4 0 0 1 6 13.4L7.5 12" },
  ],
  settings: [
    { t: "circle", cx: "12", cy: "12", r: "3" },
    { t: "path", d: "M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" },
  ],
  more: [
    { t: "circle", cx: "5.5", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" },
    { t: "circle", cx: "12", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" },
    { t: "circle", cx: "18.5", cy: "12", r: "1.2", fill: "currentColor", stroke: "none" },
  ],
  desktop: [
    { t: "rect", x: "3", y: "4", width: "18", height: "12", rx: "2" },
    { t: "line", x1: "8.5", y1: "20", x2: "15.5", y2: "20" },
    { t: "line", x1: "12", y1: "16", x2: "12", y2: "20" },
  ],
  close: [
    { t: "line", x1: "6", y1: "6", x2: "18", y2: "18" },
    { t: "line", x1: "18", y1: "6", x2: "6", y2: "18" },
  ],
  play: [
    { t: "polygon", points: "7 5 19 12 7 19 7 5" },
  ],
  graph: [
    { t: "circle", cx: "6", cy: "12", r: "2.2" },
    { t: "circle", cx: "17.5", cy: "6.5", r: "2.2" },
    { t: "circle", cx: "17.5", cy: "17.5", r: "2.2" },
    { t: "line", x1: "8.1", y1: "11", x2: "15.4", y2: "7.5" },
    { t: "line", x1: "8.1", y1: "13", x2: "15.4", y2: "16.5" },
  ],
  check: [
    { t: "polyline", points: "5 12.5 9.5 17 19 7.5" },
  ],
  edit: [
    { t: "path", d: "M12 20h9" },
    { t: "path", d: "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" },
  ],
  bell: [
    { t: "path", d: "M18 8a6 6 0 0 0-12 0c0 6-2.5 8-2.5 8h17S18 14 18 8" },
    { t: "path", d: "M10 19.5a2 2 0 0 0 4 0" },
  ],
  back: [
    { t: "polyline", points: "15 18 9 12 15 6" },
  ],
  sync: [
    { t: "polyline", points: "17 1 21 5 17 9" },
    { t: "path", d: "M3 11V9a4 4 0 0 1 4-4h14" },
    { t: "polyline", points: "7 23 3 19 7 15" },
    { t: "path", d: "M21 13v2a4 4 0 0 1-4 4H3" },
  ],
  plugin: [
    { t: "rect", x: "4", y: "4", width: "7", height: "7", rx: "1.5" },
    { t: "rect", x: "13", y: "4", width: "7", height: "7", rx: "1.5" },
    { t: "rect", x: "4", y: "13", width: "7", height: "7", rx: "1.5" },
    { t: "rect", x: "13", y: "13", width: "7", height: "7", rx: "1.5" },
  ],
};

function wbIcon(name, size, extraProps) {
  var shapes = WB_ICON_PATHS[name] || WB_ICON_PATHS.plugin;
  var sz = size || 15;
  var props = Object.assign({
    width: sz, height: sz, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: "1.7", strokeLinecap: "round", strokeLinejoin: "round",
    "aria-hidden": "true",
    style: { flexShrink: 0, display: "inline-block", verticalAlign: "middle" },
  }, extraProps || {});
  return h("svg", props, shapes.map(function (s, idx) {
    var attrs = { key: "s-" + idx };
    var keys = Object.keys(s);
    for (var i = 0; i < keys.length; i += 1) {
      if (keys[i] !== "t") attrs[keys[i]] = s[keys[i]];
    }
    return h(s.t, attrs);
  }));
}

function wbPanelIconName(panelId) {
  if (panelId === "prototype-preview") return "preview";
  if (panelId === "task-board") return "tasks";
  if (panelId === "blueprint") return "blueprint";
  if (panelId === "knowledge-vault") return "vault";
  if (panelId === "activity-stream") return "activity";
  if (panelId === "remote-commander") return "remote";
  if (panelId === "client-bridge") return "bridge";
  if (panelId === "workbench.settings") return "settings";
  return "plugin";
}
