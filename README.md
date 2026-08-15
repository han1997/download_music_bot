# Telegram 音乐下载机器人

这个项目会把你发给 Telegram 机器人的歌曲名，转发到 `https://flac.music.hi.cn/` 搜索，然后返回结果供你点选，支持试听，并给出下载链接；如果配置了本地目录，还会自动保存到指定文件夹。

## 已实现

- 只允许指定 Telegram 用户 ID 使用
- 发送歌名后搜索站点
- 返回搜索结果并用按钮选择歌曲
- 搜索结果列表及按钮直观显示音质标签（FLAC 无损 / HQ 320 / SQ 128 等）
- 支持直接试听
- 支持选择音质下载
- 自动解析真实下载链接
- 支持自动保存到本地目录
- 自动处理目标站点的 `__CBK` 和 SafeLine 挑战

## 启动

```bash
npm install
npm start
```

## Docker

1. 复制 `.env.example` 为 `.env`，填好必要参数
2. 构建镜像：

```bash
docker build -t 192.168.10.4:51001/download_music_bot:latest .
```

3. 启动容器：

```bash
docker compose up -d
```

4. 推送镜像：

```bash
docker push 192.168.10.4:51001/download_music_bot:latest
```

## 配置

配置在 `.env`：

- `IMAGE_NAME`：Compose 使用的镜像名
- `CONTAINER_NAME`：容器名
- `RESTART_POLICY`：重启策略
- `TZ`：容器时区
- `HOST_DOWNLOAD_DIR`：宿主机下载目录挂载点
- `BOT_TOKEN`：Telegram 机器人 token
- `ALLOWED_USER_IDS`：允许使用机器人的 Telegram 用户 ID，多个用逗号分隔
- `TELEGRAM_PROXY_URL`：仅 Telegram Bot API 使用的代理地址
- `DOWNLOAD_DIR`：下载保存目录，留空则不落盘
- `DEFAULT_PLATFORM`：默认平台，当前为 `kuwo`
- `SEARCH_PLATFORMS`：搜索时依次尝试的平台列表
- `SEARCH_RESULT_LIMIT`：每次最多返回多少条结果
- `REQUEST_TIMEOUT_MS`：站点请求超时

## 使用

给机器人发送：

- `Adele`
- `Hotel California`
- `周杰伦 稻香`

机器人会回搜索结果，点歌曲后可以先试听，再点音质下载。若配置了 `DOWNLOAD_DIR`，文件会同时保存到本地目录。
