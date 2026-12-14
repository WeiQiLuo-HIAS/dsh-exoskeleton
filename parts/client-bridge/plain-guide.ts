/**
 * 桌面端完全自解释、零黑话用户问答活说明书。
 * 面向普通人与初次接触外骨骼工作台的使用者；同时指导 AI 如何用日常大白话解答或直接代劳。
 */

export interface PlainGuideTopic {
  id: string;
  question: string;
  answer: string;
  steps: string[];
}

export interface PlainUserGuide {
  ok: true;
  title: string;
  tagline: string;
  askAiTip: string;
  aiInstruction: string;
  topics: PlainGuideTopic[];
  markdown: string;
  generatedAt: string;
}

export const PLAIN_GUIDE_ASK_AI_TIP = "不会用？直接在对话框里问 AI 就行。";

export const PLAIN_GUIDE_AI_INSTRUCTION =
  "【AI 回答本软件用法时的强制准则】" +
  "当用户问外骨骼工作台怎么用、某个功能在哪、或者遇到卡顿/弹窗/连手机等问题时，" +
  "请直接参照这份《外骨骼工作台用户问答活说明书》，用最平实通俗的日常大白话一步步引导，" +
  "或者直接替用户完成操作。回答普通人时严禁抛出任何开发术语、英文缩写或代码字段名，" +
  "也绝不要让用户去手动编辑配置文件。";

function createPlainGuideTopics(): PlainGuideTopic[] {
  return [
    {
      id: "what-it-does",
      question: "外骨骼工作台能帮我做什么？",
      answer:
        "它就像给你的 AI 助手配齐了工作台、资料柜、预览桌面和手机遥控器。小活一句话就能让 AI 直接干完，大活会先画出清晰计划、分批干完边干边存，并在右边栏把成品摆出来让你直接看、直接点着提修改意见。",
      steps: [
        "平时不打扰聊天，需要时点右下角「外骨骼」胶囊或直接打开右侧边栏的「外骨骼工作台」标签。",
        "遇到小事直接在对话框里说需求就行；遇到大工程可以先让 AI 在右侧「蓝图」和「预览台」对齐样子再开工。",
        "记不住任何按钮都没关系：不会用？直接在对话框里问 AI 就行，甚至可以直接让 AI 帮你打开或设置好。",
      ],
    },
    {
      id: "my-library",
      question: "怎么把自己的资料库、样板文件夹或常用经验卡挂给 AI？",
      answer:
        "打开右侧边栏里的「我的资料库」，把电脑里存放参考资料、范例模板或个人写作/工作规范的文件夹加进去。AI 平时只记一份极轻的目录清单，不占聊天记忆；真正遇到相关任务时，会自动去整篇细读对应的资料。",
      steps: [
        "在右侧边栏切到「我的资料库」，点右上角「添加资料文件夹」。",
        "点「浏览文件夹」选好电脑里的目录，选一个分类（能力资产卡、思维知识库或原典样板库）。",
        "用一句话写清楚「什么时候该看它」（比如：写论文前先看这里），点「确认添加」立刻生效，点卡片上的「预览」可随时翻看。",
      ],
    },
    {
      id: "multimodal-preview",
      question: "怎么在右侧边栏看网页、文档逐页图、图片或表格，并直接提意见？",
      answer:
        "AI 做好的网页原型、文档逐页渲染图、图片合集、文章稿件或数据表格，都会直接呈现在右侧边栏的「原型沙盘 / 预览台」里。不用切来切去翻文件夹，边看边验收。",
      steps: [
        "看图集或文档逐页图时，直接点「上一页 / 下一页」或下方缩略图翻页，点击图片可在新窗口放大看高清原图。",
        "有多个版本时，点右上角「对比」即可把两个版本并排放在一起看差异（网页和图片都支持左右对比）。",
        "满意就直接点「满意定稿」；哪一页或哪一处想改，点「提修改意见」写一句话回车，就会立刻转告对话里的 AI 修改。",
      ],
    },
    {
      id: "phone-link",
      question: "怎么一键连手机（随身外骨骼），实现双向遥控和随身拍照传电脑？",
      answer:
        "打开右侧边栏的「手机遥控」，用手机连上同一无线网络（或热点）后扫一下屏幕上的二维码，就能在手机上查看电脑进度、下达急单、审批弹窗，也能用手机拍张现场照片直接传到电脑预览台里让 AI 处理。",
      steps: [
        "在右侧边栏打开「手机遥控」，点击「手机扫码」弹出专属二维码，或用随身外骨骼手机端发起一键配对。",
        "电脑弹出配对确认框时点「允许」即可绑定成功，不需要手工抄写任何复杂地址或密钥。",
        "连上之后，离座时也能在手机上收进度通知、随手拍照传回电脑，或发一句「暂停 / 继续」控制后台任务。",
      ],
    },
    {
      id: "desktop-polite-guard",
      question: "AI 自动操作电脑桌面时，怎么防止跟我抢鼠标键盘？",
      answer:
        "右侧边栏顶部有一枚「桌面自动操作」状态开关，默认处在「礼貌让路」模式：只要检测到你刚动过鼠标或键盘，AI 就会自动礼貌暂停十几秒，等你忙完再接着干。",
      steps: [
        "「礼貌让路」（默认）：你一动电脑，AI 立刻让路暂停，不跟你抢焦点。",
        "「已暂停」：点一下顶部胶囊可随时手动暂停全部桌面自动操作，放心自己处理其他事。",
        "「离桌值守」：当你准备离开电脑、希望 AI 连续自动操作桌面完成长任务时，再点一下切到「离桌值守」即可。",
      ],
    },
    {
      id: "approvals-batches-stall",
      question: "遇到弹窗确认、大批量分批任务续跑，或者感觉 AI 卡住时怎么办？",
      answer:
        "外骨骼为长时间干重活准备了三道省心保护：敏感操作会弹窗请你亲手拍板、大批量任务会边干边分批存档方便断电续跑、助手长时间安静没动静时会自动温和提醒并支持保留成果无损重拉。",
      steps: [
        "遇到安全确认弹窗：看清顶部黄色确认条里说明的动作，放心就点「允许」，不确定就点「拒绝」，系统绝不替你悄悄放行高危动作。",
        "遇到大批量多文件/多页任务：点开任务卡片可以看到「分批存档进度：已完成 X / Y 批」以及每批存好的文件；哪怕中途停电或换个时间新开对话，也能顺着下一批接着干，不用推倒重来。",
        "感觉某个后台助手半天没动静：看状态条若显示「正在思考/输出 · 刚有进展」或「后台执行中」说明它正忙着干活；如果显示「已安静几分钟，如疑似卡住可点重拉」，点一下「重拉工位」就会完整保留当前已改好的文件，换个新助手立刻接力。",
      ],
    },
  ];
}

export function buildPlainUserGuide(): PlainUserGuide {
  const generatedAt = new Date().toISOString();
  const title = "外骨骼工作台用户问答活说明书";
  const tagline = "把复杂留给背后，把顺手留给日常：打开就能看懂，不会用直接问对话框里的 AI 就行。";
  const topics = createPlainGuideTopics();
  const lines: string[] = [
    `# ${title}`,
    "",
    `> ${tagline}`,
    `> ${PLAIN_GUIDE_ASK_AI_TIP}`,
    "",
    PLAIN_GUIDE_AI_INSTRUCTION,
  ];
  topics.forEach((topic, idx) => {
    lines.push("", `## ${idx + 1}. ${topic.question}`, "", topic.answer, "");
    for (const step of topic.steps) lines.push(`- ${step}`);
  });
  lines.push("", "---", PLAIN_GUIDE_ASK_AI_TIP);
  return {
    ok: true,
    title,
    tagline,
    askAiTip: PLAIN_GUIDE_ASK_AI_TIP,
    aiInstruction: PLAIN_GUIDE_AI_INSTRUCTION,
    topics,
    markdown: `${lines.join("\n")}\n`,
    generatedAt,
  };
}
