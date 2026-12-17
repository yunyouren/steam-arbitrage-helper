import { expect, it } from "vitest";
import { approvedItemImage, itemArt } from "./itemArt";
import { cases } from "./market";

const example="https://g.fp.ps.netease.com/market/file/5aa0ac456f0494e747d9f03cu1SihtdK";
it("preserves real provider images and provides images for all 12 stock cases",()=>{
  expect(itemArt("Other skin",example)).toEqual({thumb:example,full:example});
  const actual="https://market.fp.ps.netease.com/file/65f585e9d58ed9e4a1b0c59eNE8S8pO405";
  expect(itemArt("AUG | Tom Cat (Field-Tested)",actual)).toEqual({thumb:actual,full:actual});
  for(const [name] of cases){
    const art=itemArt(name);
    expect(art?.thumb).toMatch(/^https:\/\/community\.akamai\.steamstatic\.com\/economy\/image\//);
    expect(art?.full).toContain("/economy/image/");
  }
});
it("rejects unapproved hosts, schemes, path and inline image data",()=>{
  for(const bad of [
    "https://g.fp.ps.netease.com.bad.test/market/file/example",
    "https://g.fp.ps.netease.com/profile/avatar.jpg",
    "https://user@g.fp.ps.netease.com/market/file/example",
    "https://g.fp.ps.netease.com:444/market/file/example",
    "http://g.fp.ps.netease.com/market/file/example",
    "https://market.fp.ps.netease.com/file/",
    "https://market.fp.ps.netease.com/file/a/b",
    "https://market.fp.ps.netease.com/file/a%2Fb",
    "https://market.fp.ps.netease.com.bad.test/file/example",
    "http://market.fp.ps.netease.com/file/example",
    "data:image/svg+xml,<svg/>",
  ]) expect(approvedItemImage(bad)).toBeNull();
  expect(itemArt("Unknown skin","https://other.example/image")).toBeNull();
  expect(itemArt("Revolution Case","https://other.example/image")?.thumb).toContain("steamstatic.com");
});
