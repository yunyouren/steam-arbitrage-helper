const CASE_ZH_NAMES: Record<string, string> = {
  "Snakebite Case": "蛇噬武器箱",
  "Danger Zone Case": "头号特训武器箱",
  "Revolution Case": "变革武器箱",
  "Dreams & Nightmares Case": "梦魇武器箱",
  "Kilowatt Case": "千瓦武器箱",
  "Recoil Case": "反冲武器箱",
  "Fracture Case": "裂空武器箱",
  "Fever Case": "狂热武器箱",
  "Gallery Case": "画廊武器箱",
  "Prisma Case": "棱彩武器箱",
  "Prisma 2 Case": "棱彩 2 号武器箱",
  "Horizon Case": "地平线武器箱",
  "Clutch Case": "命悬一线武器箱",
  "Glove Case": "手套武器箱",
  "Spectrum Case": "光谱武器箱",
  "Spectrum 2 Case": "光谱 2 号武器箱",
  "Gamma Case": "伽马武器箱",
  "Gamma 2 Case": "伽马 2 号武器箱",
  "Chroma Case": "幻彩武器箱",
  "Chroma 2 Case": "幻彩 2 号武器箱",
  "Chroma 3 Case": "幻彩 3 号武器箱",
  "CS20 Case": "CS20 武器箱",
  "Shattered Web Case": "裂网大行动武器箱",
  "Operation Broken Fang Case": "狂牙大行动武器箱",
  "Operation Riptide Case": "激流大行动武器箱",
  "Operation Phoenix Weapon Case": "凤凰大行动武器箱",
  "Operation Wildfire Case": "野火大行动武器箱",
  "Operation Breakout Weapon Case": "突围大行动武器箱",
  "Operation Vanguard Weapon Case": "先锋大行动武器箱",
  "Shadow Case": "暗影武器箱",
  "Falchion Case": "弯刀武器箱",
  "Revolver Case": "左轮武器箱",
  "Mann Co. Supply Crate Key": "曼恩公司补给箱钥匙（TF2 红钥匙）",
};

const WEAR_ZH: [RegExp, string][] = [
  [/\s*\(Factory New\)\s*$/i, "（崭新出厂）"],
  [/\s*\(Minimal Wear\)\s*$/i, "（略有磨损）"],
  [/\s*\(Field-Tested\)\s*$/i, "（久经沙场）"],
  [/\s*\(Well-Worn\)\s*$/i, "（破损不堪）"],
  [/\s*\(Battle-Scarred\)\s*$/i, "（战痕累累）"],
];

export function displayItemName(hashName: string, zhName?: string | null): string {
  const custom = zhName?.trim();
  if (custom && custom !== hashName) return custom;
  const exact = CASE_ZH_NAMES[hashName];
  if (exact) return exact;
  let out = hashName;
  let changed = false;
  if (/^StatTrak™\s+/i.test(out)) {
    out = out.replace(/^StatTrak™\s+/i, "StatTrak™ ");
  }
  if (/^Souvenir\s+/i.test(out)) {
    out = out.replace(/^Souvenir\s+/i, "纪念品 ");
    changed = true;
  }
  if (/^Sticker\s*\|\s*/i.test(out)) {
    out = out.replace(/^Sticker\s*\|\s*/i, "印花 | ");
    changed = true;
  } else if (/^Sealed Graffiti\s*\|\s*/i.test(out)) {
    out = out.replace(/^Sealed Graffiti\s*\|\s*/i, "封装涂鸦 | ");
    changed = true;
  } else if (/^Music Kit\s*\|\s*/i.test(out)) {
    out = out.replace(/^Music Kit\s*\|\s*/i, "音乐盒 | ");
    changed = true;
  } else if (/^Charm\s*\|\s*/i.test(out)) {
    out = out.replace(/^Charm\s*\|\s*/i, "挂件 | ");
    changed = true;
  }
  for (const [pattern, zh] of WEAR_ZH) {
    if (pattern.test(out)) {
      out = out.replace(pattern, zh);
      changed = true;
      break;
    }
  }
  return changed ? out : hashName;
}
