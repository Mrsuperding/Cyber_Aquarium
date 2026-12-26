// The four scenes of Cyber Aquarium. Each entry is a self-contained world the ecosystem can be
// shown in. Only the water scene exists so far; the others are listed so the interface is ready
// for them — adding one means giving its entry `available: true`, a URL and an init module.

export const SCENES = [
  { key: "water", name: "水景", short: "水", title: "水族箱", hint: "鱼、水草、沉木与活水，一个真实的淡水水族箱", available: true, url: "/" },
  { key: "sky", name: "天空景", short: "天", title: "魔女的海岛", hint: "骑扫帚的魔女、花海、小镇与昼夜", available: true, url: "/sky" },
  { key: "space", name: "太空景", short: "太", title: "太空景", hint: "星舰与星云 —— 敬请期待", available: false, url: null },
  { key: "land", name: "陆地景", short: "陆", title: "陆地景", hint: "森林、山石与小动物 —— 敬请期待", available: false, url: null },
];

export function sceneByKey(key) {
  return SCENES.find((s) => s.key === key) || SCENES[0];
}
