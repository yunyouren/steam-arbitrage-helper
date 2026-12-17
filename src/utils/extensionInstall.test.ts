import {expect,it} from "vitest";
import {extensionRecordLabel,preparedRegistration} from "./extensionInstall";
const rec={id:"test",name:"test",version:"1",path:"C:\\Fixture\\one",registered:true,enabled:true,description:"",source:"unpacked"};
it("requires a matching profile registration, not just cached files",()=>{
 expect(preparedRegistration("c:/fixture/one/",[rec])).toBe("enabled");
 expect(preparedRegistration("\\\\?\\C:\\Fixture\\one",[rec])).toBe("enabled");
 expect(preparedRegistration("C:/fixture/other",[rec])).toBe("unknown");
 expect(preparedRegistration(rec.path,[{...rec,registered:false}])).toBe("unknown");
 expect(preparedRegistration(rec.path,[{...rec,enabled:null}])).toBe("registered");
 expect(preparedRegistration(rec.path,[{...rec,enabled:false}])).toBe("disabled");
 expect(extensionRecordLabel({...rec,registered:false})).toBe("仅发现缓存");
});
