"use client";
import React from "react";
import GamePage from "../page";

// 剧本专属游戏页：先复用通用 GamePage，后续按需求在该文件中重排日志/任务布局与自由探索交互
export default function ScriptGamePage(){
  return <GamePage />;
}
