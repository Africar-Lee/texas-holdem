module.exports = {
  apps: [
    {
      name: "texas-holdem",
      script: "./server/dist/index.js",
      instances: 1, // 必须单实例：房间状态保存在内存中
      exec_mode: "fork",
      node_args: "--max-old-space-size=256",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOST: "127.0.0.1",
        DATA_DIR: "./data",
      },
      max_memory_restart: "300M",
      merge_logs: true,
      time: true,
    },
  ],
};
