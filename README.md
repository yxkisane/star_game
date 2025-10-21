# Star Game - Coop Card Roguelike (MVP)

本仓库包含：
- 前端：Next.js + shadcn/ui + Redux Toolkit + Socket.io 客户端 + PWA
- 后端：Node.js (Express + Socket.io + GraphQL Apollo Server)

## 本地启动
1. 安装依赖（根与 server 共用 pnpm workspace）
2. 启动后端 Socket.io 服务
3. 启动前端 Next.js

### 步骤
- 安装依赖
  - 根目录：`pnpm install`
  - 服务端：`pnpm --filter star_game-server install`
- 启动服务端：`pnpm server`
- 启动前端：`pnpm dev`

前后端地址通过环境变量统一配置：

- `NEXT_PUBLIC_API_URL` 前端 GraphQL 端点（默认 `http://localhost:4000/graphql`）
- `NEXT_PUBLIC_WS_URL` 前端 Socket.IO 端点（默认 `http://localhost:4000`）
- `NEXT_PUBLIC_UPLOADS_HOST`/`NEXT_PUBLIC_UPLOADS_PROTO`/`NEXT_PUBLIC_UPLOADS_PORT` 配置 Next Image 远程图片（用于 `/uploads/**` 资源在生产环境的域名）

后端跨域（CORS）通过 `CORS_ORIGINS` 控制，支持逗号分隔多个来源或 `*` 放开所有；未设置时默认允许 `http://localhost:3000`。

数据库（可选）
- 设置环境变量 `DATABASE_URL` 指向 PostgreSQL（如：postgresql://user:pass@localhost:5432/star_game）
- 生成客户端：`pnpm --filter star_game-server prisma:generate`
- 初始化迁移：`pnpm --filter star_game-server prisma:migrate`

## 功能概览（MVP）
- 创建/加入房间，实时同步玩家列表、职业选择与准备状态（API 已定义，UI 待补充）
- GraphQL 查询职业列表（示例）
- PWA 基础文件（manifest + service worker）
- Admin 页面：/admin 可查看/新增职业（如未配置数据库，则使用内置回退数据查询；新增需配置数据库）

## 路线图
- [ ] 职业/角色/箱庭配置的后端模型与管理 API（PostgreSQL + Prisma）
- [ ] 房间状态持久化（Redis）
- [ ] 战斗与地图系统（Phaser/Pixi）
- [ ] A* 寻路 + 随机地图生成
- [ ] JWT 登录与 OAuth
- [ ] 卡牌系统与状态机This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

默认前端开发地址为 `http://localhost:3000`（Next Dev），也可根据需要调整。

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
