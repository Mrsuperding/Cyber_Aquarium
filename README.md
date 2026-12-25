# Cyber Aquarium — 赛博鱼缸

桌面数字生态鱼缸项目。ESP32-S3 驱动的自主生态系统，支持局域网网页控制。

## 项目结构

```
cyber-aquarium/
├── core/                      # 核心生态逻辑（平台无关，仅依赖 numpy）
│   ├── fish.py                # 鱼类实体：状态、成长、饥饿
│   ├── fish_manager.py        # 生态管理器：鱼群、食物、tick 驱动
│   ├── fish_behavior.py       # 行为引擎：Boids + 喂食 + 边界 + 漫游
│   ├── boids.py               # Boids 群游算法（向量化 numpy）
│   ├── food.py                # 食物实体：下落、漂移
│   ├── environment.py         # 环境：水草、气泡、光照
│   ├── collision.py           # 碰撞检测、边界力
│   └── vector.py              # 向量工具
│
├── simulator/                 # PC 端模拟器（pyglet 渲染）
│   ├── main.py                # 入口：窗口、事件循环、交互
│   ├── renderer.py            # 渲染器：鱼、食物、环境绘制
│   └── test_headless.py       # 无头测试：验证生态逻辑
│
├── web/                       # 局域网管理页面（阶段二）
├── firmware/                  # ESP32-S3 固件（阶段三）
├── assets/                    # 美术资源
└── docs/                      # 设计文档
```

## 快速开始

### 运行 PC 模拟器（含局域网 Web 控制台）

```bash
python simulator/main.py
```

启动后控制台会打印局域网地址，例如：

```
Web console: http://10.25.174.67:8123  (phone/PC on same LAN)
```

手机/电脑连接同一 Wi-Fi，浏览器打开该地址即可控制鱼缸。

### 运行无头测试

```bash
python simulator/test_headless.py
```

## 操作说明

| 按键 | 功能 |
|------|------|
| F | 投放 5 份鱼食 |
| A | 添加随机鱼种 |
| R | 移除最后一条鱼 |
| C | 清除所有食物 |
| H | 切换 HUD 显示 |
| 鼠标点击 | 在点击位置投放 3 份鱼食 |
| ESC | 退出 |

## 生态行为

### Boids 群游算法
- **Separation**（分离）：避免鱼之间过度靠近
- **Alignment**（对齐）：与附近鱼保持相似方向
- **Cohesion**（聚合）：向附近鱼群中心靠拢

### 扩展规则
- 边界自动转向
- 发现鱼食主动追逐
- 鱼饿了增加觅食行为
- 吃到食物后更新饱食度
- 随时间成长，体型变化

### 鱼种

| 鱼种 | 基础体型 | 基础速度 | 饥饿速率 |
|------|---------|---------|---------|
| 金鱼 | 18 | 70 | 0.8/s |
| 霓虹灯鱼 | 12 | 95 | 1.0/s |
| 神仙鱼 | 24 | 55 | 0.6/s |

## 开发阶段

- [x] **阶段一**：PC 鱼缸模拟器 — 核心生态 + Boids + 喂食
- [x] **阶段二**：Web 局域网管理 — FastAPI + WebSocket + 单页控制台
- [ ] **阶段三**：ESP32 硬件驱动 — LCD + 触摸 + 摄像头 + Wi-Fi
- [ ] **阶段四**：生态逻辑迁移 — ESP32 FreeRTOS
- [ ] **阶段五**：摄像头互动与高级生态

## Web API

| 方法 | 路径 | 功能 |
|------|------|------|
| GET | `/` | Web 控制台（单页） |
| GET | `/api/status` | 完整生态状态 JSON |
| GET | `/api/species` | 可用鱼种列表 |
| POST | `/api/fish/add` | 添加鱼 `{"species","count"}` |
| POST | `/api/fish/remove` | 移除鱼 `{"fish_id"}` 或 `{"species","count"}` |
| POST | `/api/fish/clear` | 清空鱼群 |
| POST | `/api/feed` | 投食 `{"amount","x"}` |
| POST | `/api/food/clear` | 清空食物 |
| POST | `/api/config` | 配置 `{"speed_scale","light_level"}` |
| WS | `/ws` | 实时状态推送（2 Hz） |

## 技术栈

| 部分 | 技术 |
|------|------|
| 核心逻辑 | Python + NumPy |
| PC 模拟器 | pyglet |
| Web 管理页 | Vue 3（计划） |
| 通信协议 | HTTP + WebSocket（计划） |
| ESP32 固件 | ESP-IDF（计划） |
