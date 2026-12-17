import type { SteamExtensionInfo } from "../types";

function samePath(value:string) {
  return value.replace(/^\\\\\?\\UNC\\/i,"\\\\").replace(/^\\\\\?\\/,"").replace(/\\/g,"/").replace(/\/+$/,"").toLowerCase();
}
export function preparedRegistration(path:string|undefined, records:SteamExtensionInfo[]) {
  if(!path)return "unknown";
  const record=records.find(r=>r.registered&&r.source==="unpacked"&&samePath(r.path)===samePath(path));
  return !record?"unknown":record.enabled===true?"enabled":record.enabled===false?"disabled":"registered";
}
export function extensionRecordLabel(r:SteamExtensionInfo) {
  if(!r.registered)return "仅发现缓存";
  return r.enabled===true?"配置中启用":r.enabled===false?"配置中停用":"已登记 · 状态未知";
}
