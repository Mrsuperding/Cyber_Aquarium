# 3D 模型

全部模型来自 [Mint 的免费模型库](https://mint.gg/free-3d-models)，许可均为 **CC0 1.0 Universal**（公有领域，可商用，无需署名）。
每个模型是单个网格，带彩色、法线、金属度/粗糙度贴图各一张。

| 文件 | 内容 | 在鱼缸中的用途 | 来源页面 |
|------|------|----------------|----------|
| `neon-tetra-fish.glb` | 霓虹灯鱼 | 鱼 | [mint.gg/free-3d-models/neon-tetra-fish](https://mint.gg/free-3d-models/neon-tetra-fish) |
| `freshwater-angelfish.glb` | 神仙鱼 | 鱼 | […/freshwater-angelfish](https://mint.gg/free-3d-models/freshwater-angelfish) |
| `guppy-fish.glb` | 孔雀鱼 | 鱼 | […/guppy-fish](https://mint.gg/free-3d-models/guppy-fish) |
| `betta-fish.glb` | 斗鱼 | 鱼 | […/betta-fish](https://mint.gg/free-3d-models/betta-fish) |
| `discus-fish.glb` | 七彩神仙鱼 | 鱼 | […/discus-fish](https://mint.gg/free-3d-models/discus-fish) |
| `driftwood-branch.glb` | 浮木枝条 | 沉木 | […/driftwood-branch](https://mint.gg/free-3d-models/driftwood-branch) |
| `green-fern-frond.glb` | 蕨叶 | 沉木上和周围的蕨类植物丛（模仿水榕、铁皇冠） | […/green-fern-frond](https://mint.gg/free-3d-models/green-fern-frond) |
| `green-moss-ball.glb` | 绿藻球 | 藻球点缀 | […/green-moss-ball](https://mint.gg/free-3d-models/green-moss-ball) |
| `tall-wild-grass-clump.glb` | 高草丛（减面版，约 2 千个三角面） | 岩石旁和后方的高草 | […/tall-wild-grass-clump](https://mint.gg/free-3d-models/tall-wild-grass-clump) |
| `green-grass-clump.glb` | 青草丛（减面版，约 1.6 千个三角面） | 前景矮草 | […/green-grass-clump](https://mint.gg/free-3d-models/green-grass-clump) |

鱼模型各约 1.9 万个三角面。金鱼模型已按要求移除：生态里仍然可以有金鱼，但 3D 水景不显示它们。

## 文件是如何得到的

1. 下载页面提供的 USDZ 版本，用 Three.js 的 `USDLoader` 读取、合并重复顶点，再用 `GLTFExporter` 导出为 GLB；
2. 把贴图转为 JPEG 以缩小体积（彩色贴图质量 90，法线与粗糙度贴图质量 92–94）；
3. 两种草丛再用 `tools/decimate_glb.py` 减面（保留贴图和法线），得到现在的版本：
   青草丛 18,910 → 1,578 个三角面，高草丛 18,296 → 2,000 个三角面。

下载与转换脚本在 `.ai/tmp/` 下：`mint_get.py`（下载并转换）、`usdz_to_glb.py`、`glb_repack.py`（这些脚本是开发机上的工具，不在仓库中）。

## 仓库中的存放方式

模型文件总共约 12 MB。为了能在限制单次上传大小的网络上同步，仓库里存放的是一个压缩包的 116 个分卷（`pack/cyber-aquarium-models.zip.001` … `.116`）和一份记录了每个分卷、每个模型校验值的清单（`pack/manifest.json`）；
可以直接使用的 `.glb` 文件不纳入版本管理（见 `.gitignore`）。

克隆仓库后，还原一次模型：

```bash
python tools/models_pack.py unpack
```

脚本会把分卷拼回压缩包，核对整体和每个文件的 SHA-256，然后把 `.glb` 文件写到本目录。
新增或替换模型后，重新生成分卷：

```bash
python tools/models_pack.py pack
```

## 使用位置

- 鱼的游动形变：`web/static/3d/fishview.js`
- 鱼的形状参数与体型换算（吻部、尾柄、胸鳍区域）：`web/static/3d/species3d.js`
- 植物与沉木的摆放：`web/static/3d/flora.js`

模型的加载方式见 `web/static/3d/assets.js`；如果模型加载失败，鱼缸会退回到程序生成的水草和沉木。
