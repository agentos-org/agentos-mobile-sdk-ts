import { OpenToolModule, PageBridge, pageHost, type MobileSDKOptions } from './bridge.js';
import { isValidStatus } from './common.js';
import { ModelKitModule } from './modelkit.js';
import { SystemModule } from './system.js';

export { ModelKitModule, ModelTask, type AppModel, type AppModelRegistration,
  type AppModelUpdate, type AppModelWriteResult, type ChatEndpoint, type ModelRequest } from './modelkit.js';
export { AgentOSMobileError, type Data } from './common.js';
export { OpenToolModule, type BridgeRequest, type CallOptions, type MobileBridge,
  type MobilePageHost, type MobileSDKOptions } from './bridge.js';
export { SystemModule, type MobileLayout } from './system.js';

/** WebView page client. Tool-only APIs live in agentos-mobile-sdk-ts/quickjs. */
export class AgentOSMobileSDK {
  readonly opentool: OpenToolModule;
  readonly modelkit: ModelKitModule;
  readonly system = new SystemModule();
  readonly recent: { setStatus(text: string | null): boolean };

  constructor(options: MobileSDKOptions = {}) {
    const bridge = new PageBridge(options);
    this.opentool = new OpenToolModule(bridge);
    this.modelkit = new ModelKitModule(request => bridge.request(request));
    this.recent = {
      setStatus(text) {
        const host = options.host ?? pageHost();
        return isValidStatus(text) && host?.setRecentStatus?.(text) === true;
      }
    };
  }
}
