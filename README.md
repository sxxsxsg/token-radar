# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sxxsxsg/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sxxsxsg/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token Radar V7 从 758 条快照记录中筛出 198 个无代币记录的候选协议，覆盖观察名单 40/40。另有 144 条无代币记录的协议未通过筛选，416 条已有代币记录；其中 128 条有正市值，独立展示，不参与候选排名。离线看板支持总榜、协议详情和挖矿情景排序。

## 条件价值与排序

- **条件价值 C**：假设有代币时的估算市值，`C ≈ TVL × 0.1595 × (TVL / $100M)^-0.4777`。运行时用快照中 128 个市值和 TVL 均为正的协议做普通最小二乘（OLS）拟合：以 `ln(TVL / $100M)` 为自变量、`ln(市值 / TVL)` 为因变量，本快照的截距为 `-1.835627`、斜率为 `-0.477734`。C 只使用 TVL，不使用 7 日变化、跟踪年龄、链数或类别；区间由拟合残差的分位数给出，不是保证覆盖率的置信区间。
- **正式排序值 S**：`S = C × (0.8 + 0.4s)`，相对 C 的调整幅度最多为 ±20%，无 `s` 时取 `S = C`。`s` 是基于快照同侪的代币记录分数，不是未来发币概率。总榜默认按 S 排序，也可切换到纯 C 排序。

## 回测

在 95 个有日期的正市值样本上，以固定市值/TVL 倍数为基线。下表为中位倍误差，越低越好：

| 切分方式 | 基线 → C 模型 |
| --- | --- |
| 留一法 | ×5.00 → ×3.23 |
| 2025 年及以后（以 2025-01-01 为界） | ×5.35 → ×3.08 |
| 按时间滚动（walk-forward） | ×5.43 → ×2.85 |

留一法中，P25–P75 区间覆盖 47.4%（45/95），P10–P90 区间覆盖 77.9%（74/95）。三种切分的样本外对数市值 R² 分别为 0.131、−0.235、0.004，模型对绝对市值的解释力仍弱。

## 挖矿判定

默认情景为本金 $10,000、空投份额 7%、周期 12 周、年化机会成本率 4%，费用为待核对的区间假设。情景空投额按 `S × 空投份额 × 本金 / (TVL + 本金)` 估算，不代表实际收益。扣费后净额高于机会成本、且扣除机会成本后每小时净额高于 $25，判为 `farm`；扣费后仍为正但未达上述门槛，判为 `thin`（页面显示 `Marginal`）；扣费后净额不为正，判为 `skip`。

198 条候选在默认情景下的判定分布：**125 farm / 68 thin / 5 skip**。挖矿视图按扣除机会成本后的每小时净额排序，不改变正式名次。S 高的行 TVL 大，情景 drop 被 /(TVL+本金) 稀释，故头部多为 skip；farm 集中在中小 TVL 行。

## 运行

harness 直接运行 `.ts`（V6 已验证可行）。
使用 Node.js 22，在仓库根目录运行（将输入路径替换为实际快照位置）：

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json
python3 -m http.server 8000 --directory out
```

输出目录包含榜单 `board.json`、看板数据 `data.js`、`dossier.json` 和静态看板。启动本地服务后访问端口 `8000` 的 `/dashboard/`，无需联网。
复制产物时，必须整体复制 `/output`（`dashboard/index.html` 通过 `../data.js` 引用上级目录的 `data.js`，单独复制 `dashboard/` 无法运行）。

---

<sub>Entered on [make.fun](https://make.fun/?ref=9wx9xbdw&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
