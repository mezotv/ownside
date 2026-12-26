/**
 * Wire format of LogRocket events. Each message lists its fields as name:number:type.
 * A type is a scalar, a message, `value` for a serialized JavaScript value, a map, or
 * the names of an enum in numeric order. Brackets mark a repeated field, and an
 * exclamation mark a value that is sent even when it is undefined.
 */
const definitions = {
  Activate: "",
  Buffer:
    "eventCount:1:uint32 hrefActivityCounts:2:map<uint32> userID:3:string scrollableNodes:5:Buffer.ScrollableNode[]",
  "Buffer.ScrollableNode":
    "href:1:string maxScroll:2:float nodePath:3:Buffer.Selector[]",
  "Buffer.Selector":
    "nodeName:1:string id:2:string classList:3:string[] nthChild:4:int32",
  ConditionalRecordingConfirmation: "recordingConditionID:1:string",
  CustomEvent:
    "eventName:1:string eventProperties:2:map<CustomEvent.EventPropertyVariant> url:3:string",
  "CustomEvent.EventPropertyVariant":
    "stringVal:1:string[] doubleVal:2:double[] boolVal:3:bool[]",
  DebugLog: "message:1:string",
  Event:
    "time:1:double type:2:string data:3:bytes threadID:4:uint32 seqID:5:uint32 stackTrace:6:Event.StackFrame[] fileMap:9:map<string> sessionID:10:uint32 timeOffset:11:double platformType:12:UNKNOWN|WEB|ANDROID|IOS canSkipAssetCache:13:bool causalSeqIDs:14:uint32[]",
  "Event.StackFrame":
    "lineNumber:1:uint32 columnNumber:2:uint32 fileName:3:string functionName:4:string className:5:string rawStackFrame:6:string",
  EventList: "events:1:Event[]",
  Identify:
    "userID:1:string name:2:string email:3:string isAnonymous:4:bool traits:5:map<string> isUpdate:6:bool",
  InitialPageLoadMetrics:
    "initialPageLoadTime:1:uint32 timeToFirstByte:2:uint32 largestContentfulPaintTime:3:uint32",
  IntercomShow: "",
  Metadata:
    "release:1:string username:2:string browserInfo:3:Metadata.BrowserInfo sdkVersion:4:string scriptVersion:5:string country:6:string region:7:string city:8:string latitude:9:float longitude:10:float ip:11:string isInactive:12:bool outsideIntegrations:13:Metadata.OutsideIntegrations initialPageLoadMetrics:15:InitialPageLoadMetrics deviceInfo:16:Metadata.DeviceInfo scriptSrc:17:string appInfo:18:Metadata.AppInfo replayType:19:UNKNOWN|DOM|SKIA|PDF|PIXEL|MCP sdkOptions:20:Metadata.SDKOptions sdkState:21:Metadata.SDKState",
  "Metadata.BrowserInfo":
    "href:1:string language:3:string platform:5:string useragent:6:string version:7:string referrer:8:string isLocalhost:9:bool",
  "Metadata.OutsideIntegrations":
    "hasIntercom:1:bool hasZendesk:2:bool hasDesk:3:bool hasZendeskChat:4:bool",
  "Metadata.SDKOptions": "shouldAggregateConsoleErrors:1:bool",
  "Metadata.SDKState":
    "config:1:string isIframe:2:bool isCrossDomainIframe:3:bool skippedExistingPersistedData:4:bool startTime:5:double originalStartTime:6:double loadTime:7:double logs:8:Metadata.SDKState.StateLog[] isWebView:9:bool",
  "Metadata.SDKState.StateLog":
    "time:1:double message:2:string recordingID:3:string",
  PreviousSession: "recordingID:1:string sessionID:2:uint32",
  ZendeskShow: "",
  "browser.AdoptedStyleSheetsEvent": "nodeId:1:uint32 sheetIds:2:uint32[]",
  "browser.BatchStyleChangeEvent":
    "changes:1:browser.StyleChangeEvent[] cacheCookies:2:map<string>",
  "browser.CacheableAsset":
    "url:1:string source:2:SOURCE_IMG|SOURCE_USE|SOURCE_LINK",
  "browser.CacheableAssetsEvent":
    "assets:1:browser.CacheableAsset[] exceededMaxUrls:2:bool",
  "browser.ClientHintsEvent": "platform:1:string platformVersion:2:string",
  "browser.ConstructedStyleSheetEvent":
    "sheetId:1:uint32 sheetContents:2:string cacheCookies:3:map<string>",
  "browser.DeadClick":
    "clickSeqID:1:double text:2:string href:3:string componentTree:4:string[] nodePath:5:browser.Selector[]",
  "browser.FrustratingNetworkEvent":
    "url:1:string method:2:string graphqlName:3:string graphqlType:4:string networkRequestEventId:5:string browserHref:6:string frustrationTime:7:uint64",
  "browser.IframeInitEvent": "iframeNodeID:1:uint32 tabID:2:string",
  "browser.InputChangeEvent":
    "nodeId:1:uint32 text:2:string nodePath:3:browser.Selector[] isChecked:4:bool",
  "browser.InputEvent": "nodeId:1:uint32 text:2:string isChecked:3:bool",
  "browser.LoadEvent": "DOM:1:bool load:2:bool",
  "browser.MouseEvent":
    "eventType:1:MOUSEOVER|MOUSEOUT|MOUSEUP|MOUSEDOWN|MOUSELEAVE|MOUSEENTER|DRAGSTART|DRAGEND|DRAGLEAVE|CLICK|CONTEXTMENU|DBLCLICK|DROP|MOUSEMOVE|DRAGOVER|DRAGENTER|DRAG|FOCUS|BLUR|TOUCHSTART|TOUCHMOVE|TOUCHEND|MOUSEHOVER domTarget:2:string button:3:uint32 clientX:4:int32 clientY:5:int32 nodeId:6:uint32 isRageClick:7:bool text:8:string componentTree:9:string[] nodePath:10:browser.Selector[] moves:11:browser.MouseMove[] url:12:string hovers:13:browser.MouseHover[]",
  "browser.MouseHover":
    "nodePath:1:browser.Selector[] timeSpent:2:uint32 offsetX:3:int32 offsetY:4:int32",
  "browser.MouseMove":
    "clientX:1:int32 clientY:2:int32 timeOffset:3:uint32 nodeId:4:uint32",
  "browser.NPSEvent":
    "surveyID:1:string score:2:uint32 feedback:3:string provider:4:WOOTRIC|DELIGHTED",
  "browser.NavigationEvent":
    "href:1:string navigationType:2:PAGE_LOAD|POP_STATE|PUSH_STATE|REPLACE_STATE|PAGE_REFRESH|HISTORY_BACK|HISTORY_FORWARD perfNow:3:double originHref:4:string",
  "browser.Node":
    "id:1:uint32 documentTypeInfo:2:browser.Node.DocumentTypeInfo commentInfo:3:browser.Node.CommentInfo textInfo:4:browser.Node.TextInfo elementInfo:5:browser.Node.ElementInfo documentInfo:6:browser.Node.DocumentInfo isTainted:7:bool documentFragmentInfo:8:browser.Node.DocumentFragmentInfo",
  "browser.Node.CommentInfo": "textContent:1:string",
  "browser.Node.DocumentFragmentInfo": "childNodes:1:browser.Node[]",
  "browser.Node.DocumentInfo": "childNodes:1:browser.Node[]",
  "browser.Node.DocumentTypeInfo":
    "name:1:string publicId:2:string systemId:3:string",
  "browser.Node.ElementInfo":
    "tagName:1:string attributes:2:map<value> childNodes:4:browser.Node[] localContents:5:string",
  "browser.Node.TextInfo":
    "textContent:1:string isStyleNode:2:bool boundingRect:3:browser.Node.TextInfo.Rectangle",
  "browser.Node.TextInfo.Rectangle": "width:1:float height:2:float",
  "browser.NodeChangeEvent":
    "removed:1:browser.NodeChangeEvent.RemoveEvent[] addedOrMoved:2:browser.NodeChangeEvent.AddOrMoveEvent[] attributes:3:browser.NodeChangeEvent.AttributeEvent[] text:4:browser.NodeChangeEvent.TextEvent[] baseHref:5:string version:6:uint32 cacheCookies:7:map<string>",
  "browser.NodeChangeEvent.AddOrMoveEvent":
    "nodeData:1:browser.Node nextSiblingId:2:uint32 parentNodeId:3:uint32 isRemoved:4:bool",
  "browser.NodeChangeEvent.AttributeEvent":
    "nodeId:1:uint32 attributes:2:map<value> removedAttributes:3:string[]",
  "browser.NodeChangeEvent.RemoveEvent": "nodeId:1:uint32",
  "browser.NodeChangeEvent.TextEvent":
    "nodeId:1:uint32 textContent:2:string boundingRect:3:browser.NodeChangeEvent.TextEvent.Rectangle",
  "browser.NodeChangeEvent.TextEvent.Rectangle": "width:1:float height:2:float",
  "browser.NodeInitEvent":
    "rootNode:2:browser.Node baseHref:3:string cacheCookies:4:map<string> styleRuleIsGroupingRule:5:bool",
  "browser.PIIExposureEvent":
    "redactedInputContext:1:browser.PIIExposureEvent.RedactedInputContext",
  "browser.PIIExposureEvent.RedactedInputContext":
    "matchedItem:1:string matchIndex:2:uint32 source:3:string reqId:4:string",
  "browser.ScrollEvent": "nodeId:1:uint32 top:2:float left:3:float",
  "browser.Selector":
    "nodeName:1:string id:2:string classList:3:string[] nthChild:4:int32",
  "browser.ShadowInitEvent":
    "shadowRootNode:1:browser.Node parentNodeId:2:uint32 cacheCookies:3:map<string>",
  "browser.StyleChangeEvent":
    "eventType:1:INSERT_RULE|DELETE_RULE|SET_PROPERTY|REMOVE_PROPERTY|REPLACE nodeId:2:uint32 ruleIndex:3:uint32 ruleText:4:string sheetId:5:uint32 parentGroupId:6:uint32 cacheCookies:7:map<string> propertyName:8:string propertyValue:9:string priority:10:string sheetContents:11:string",
  "browser.StyleContents":
    "nodeId:1:uint32 localContents:2:string href:3:string snapshot:4:string cacheCookies:5:map<string>",
  "browser.StyleSheetDisabledEvent": "sheetId:1:uint32 disabled:2:bool",
  "browser.TreeLoopError":
    "loopBreakCount:1:uint32 loopBreakNodeIds:2:uint32[]",
  "browser.TriggerDialogElement":
    "nodeId:1:uint32 type:2:DIALOG_OPEN_MODELESS|DIALOG_OPEN_MODAL|DIALOG_CLOSE",
  "browser.TriggerPopoverElement":
    "nodeId:1:uint32 type:2:POPOVER_OPEN|POPOVER_CLOSE",
  "browser.UTMParamsEvent":
    "href:1:string utmSource:2:string utmMedium:3:string utmCampaign:4:string utmTerm:5:string utmContent:6:string",
  "browser.UnloadEvent":
    "time:1:double sessionID:2:uint32 tabID:3:string threadID:4:uint32 seqID:5:uint32 startTime:6:double activityPings:7:uint32 eventCount:8:uint32 pendingReadFailed:9:bool pendingEventCount:10:int32 pendingSeqID:11:int32 didSkipSerializingEvents:12:bool",
  "browser.ViewportResizeEvent": "width:1:uint32 height:2:uint32",
  "core.Exception":
    "exceptionType:1:UNHANDLED_REJECTION|WINDOW|MESSAGE|CONSOLE|ANDROID|IOS errorType:2:string message:3:value! release:4:string browserHref:5:string browserUseragent:6:string userName:7:string userEmail:8:string level:9:string logger:10:string tags:11:map<string> extra:12:map<string> ip:13:string country:14:string region:15:string city:16:string latitude:17:float longitude:18:float count:19:uint32 hashCode:20:string messageArgs:21:value! isCrash:23:bool forceIngest:24:bool",
  "core.LogEvent":
    "logLevel:1:DEBUG|INFO|LOG|WARN|ERROR args:2:value[] tag:3:string",
  "core.PageTitleChange": "title:1:string",
  "error.Truncated": "reason:1:string",
  "feedback.Choice": "label:1:string metadata:2:string",
  "feedback.ChoiceResponse":
    "guideID:1:string stepID:2:string selectedChoices:3:feedback.Choice[] submissionID:4:string guideName:5:string actionID:6:string questionTitle:7:string questionDescription:8:string questionType:9:string questionIndex:10:uint32",
  "feedback.EndScreenActionEvent":
    "guideID:1:string stepID:2:string action:3:string submissionID:4:string guideName:5:string",
  "feedback.FeedbackResponse":
    "guideID:1:string stepID:2:string userFeedback:3:string submissionID:4:string guideName:5:string actionID:6:string questionTitle:7:string questionDescription:8:string questionType:9:string questionIndex:10:uint32",
  "feedback.RankingResponse":
    "guideID:1:string stepID:2:string ranking:3:string[] submissionID:4:string guideName:5:string actionID:6:string questionTitle:7:string questionDescription:8:string questionType:9:string questionIndex:10:uint32",
  "feedback.RatingResponse":
    "guideID:1:string stepID:2:string rating:3:uint32 submissionID:4:string guideName:5:string actionID:6:string ratingMin:7:int32 ratingMax:8:int32 questionTitle:9:string questionDescription:10:string questionType:11:string questionIndex:12:uint32",
  "filter.EndTransaction": "id:1:string",
  "filter.ErrorState":
    "filterHash:1:string filterType:2:string browserHref:3:string referralHref:4:string textContent:5:string",
  "filter.ForceMatch": "id:1:string",
  "filter.Match":
    "uuid:1:string duration:2:double uuids:3:string[] networkMatchData:4:filter.NetworkMatchData",
  "filter.NetworkMatchData":
    "href:1:string requestBody:2:string responseBody:3:string",
  "filter.StartTransaction": "id:1:string",
  "filter.VisibleElement":
    "uuids:1:string[] textContent:2:string browserHref:3:string",
  "guide.GuideStateChanged":
    "version:1:uint32 guideID:2:string currentStepID:3:string status:4:UNKNOWN|NOT_STARTED|IN_PROGRESS|COMPLETED|DISMISSED|ENDED firstSeenAt:5:double lastShownAt:6:double completedAt:7:double dismissedAt:8:double stateChangedAt:9:double mutationID:10:string currentActionID:11:string submissionID:12:string hasAnswers:13:bool currentActionPosition:14:uint32",
  "guide.GuideStepEnd":
    "guideID:1:string stepID:2:string guideName:3:string isComplete:4:string submissionID:5:string interaction:6:UNKNOWN|PRIMARY|SECONDARY|DISMISS|ANCHOR_CLICK|AUTO_ADVANCE|ANCHOR_NOT_FOUND|ANCHOR_LOST|ERROR url:7:string selector:8:string text:9:string",
  "guide.GuideStepStart":
    "guideID:1:string stepID:2:string guideName:3:string submissionID:4:string",
  "metrics.Measurement": "timestamp:1:int64 value:2:double",
  "metrics.Metric":
    "metricType:1:timeToFirstByte|largestContentfulPaintTime|initialPageLoadTime|firstInputDelay|cumulativeLayoutShift|mobileFrameRenderTime|navigationComplete|firstContentfulPaintTimeSoft|largestContentfulPaintTimeSoft|interactionToNextPaintSoft|cumulativeLayoutShiftSoft measurements:2:metrics.Measurement[] extra:3:map<string>",
  "network.NetworkStatusEvent":
    "online:1:bool effectiveType:2:UNKNOWN|NONE|SLOW2G|TWOG|THREEG|FOURG",
  "network.RequestEvent":
    "reqId:1:string url:2:string headers:3:map<string> body:4:value! method:5:GET|HEAD|POST|PUT|DELETE|CONNECT|OPTIONS|TRACE|PATCH referrer:6:string mode:7:string credentials:8:string initiatorType:9:UNKNOWN|LINK|SCRIPT|CSS|IMG|IMAGE|OTHER|NAVIGATION|TRACK|VIDEO|XHR|FETCH|IONIC bodyReferenceSeqID:10:uint32",
  "network.ResponseEvent":
    "reqId:1:string status:2:uint32 headers:3:map<string> body:4:value! url:5:string count:6:uint32 release:7:string browserUseragent:8:string userName:9:string userEmail:10:string ip:11:string method:12:GET|HEAD|POST|PUT|DELETE|CONNECT|OPTIONS|TRACE|PATCH duration:13:double operationName:14:string operationType:15:string browserHref:16:string skipAnalyticsIngestion:17:bool forceIngest:18:bool responseType:19:DEFAULT|BASIC|CORS|ERROR|OPAQUE|OPAQUEREDIRECT isGraphqlError:20:bool bodyReferenceSeqID:21:uint32 resourceTiming:22:network.ResponseEvent.ResourceTiming",
  "network.ResponseEvent.ResourceTiming":
    "startTime:1:double duration:2:double workerStart:3:double redirectStart:4:double redirectEnd:5:double fetchStart:6:double domainLookupStart:7:double domainLookupEnd:8:double connectStart:9:double secureConnectionStart:10:double connectEnd:11:double requestStart:12:double finalResponseHeadersStart:13:double responseStart:14:double responseEnd:15:double firstInterimResponseStart:16:double serverTiming:17:network.ResponseEvent.ResourceTiming.ServerTiming[]",
  "network.ResponseEvent.ResourceTiming.ServerTiming":
    "name:1:string duration:2:double description:3:string",
  "performance.BusyFrames":
    "measurements:1:performance.BusyFrames.Measurement[] url:2:string elapsedTime:3:float",
  "performance.BusyFrames.Measurement": "busyFrames:1:uint32 timestamp:2:int64",
  "performance.FirstInputDelay": "duration:1:uint32",
  "performance.LongAnimationFrames":
    "longAnimationFrames:1:performance.LongAnimationFrames.LongAnimationFrame[] timeOrigin:2:double",
  "performance.LongAnimationFrames.LongAnimationFrame":
    "startTime:1:double duration:2:float blockingDuration:3:float renderStart:4:double styleAndLayoutStart:5:double scripts:6:performance.LongAnimationFrames.LongAnimationFrame.Script[]",
  "performance.LongAnimationFrames.LongAnimationFrame.Script":
    "invoker:1:string invokerType:2:string sourceURL:3:string sourceFunctionName:4:string sourceCharPosition:5:sint32 duration:6:float",
  "performance.LongTasks":
    "longTasks:1:performance.LongTasks.LongTask[] timeOrigin:2:double",
  "performance.LongTasks.LongTask":
    "name:1:string startTime:2:int64 duration:3:float attribution:4:performance.LongTasks.LongTask.Attribution[]",
  "performance.LongTasks.LongTask.Attribution":
    "containerType:1:string containerName:2:string containerId:3:string containerSrc:4:string",
  "performance.Memory":
    "measurements:1:performance.Memory.Measurement[] url:2:string",
  "performance.Memory.Measurement": "usedHeap:1:float timestamp:2:int64",
  "redux.InitialState": "storeId:1:uint32 state:2:value!",
  "redux.ReduxAction":
    "action:1:value! duration:2:float storeId:3:uint32 stateDelta:4:value state:5:value count:6:uint32",
} as const;

export type MessageName = keyof typeof definitions;

export interface Field {
  /** Send the value even when it is undefined. */
  always?: boolean;
  /** Enum members in numeric order. */
  members: readonly string[];
  name: string;
  number: number;
  repeated: boolean;
  /** The value type of a map field. */
  entry?: string;
  type: string;
}

const parseField = (text: string): Field => {
  const [name = "", number = "0", kind = ""] = text.split(":");
  const always = kind.endsWith("!");
  const repeated = kind.endsWith("[]");
  const type = kind.replace(/(?:\[\]|!)$/u, "");
  const entry = /^map<(?<entry>.+)>$/u.exec(type)?.groups?.entry;
  return {
    ...(always && { always }),
    members: type.includes("|") ? type.split("|") : [],
    name,
    number: Number(number),
    repeated,
    type: entry === undefined ? type : "map",
    ...(entry !== undefined && { entry }),
  };
};

const parsed = new Map<string, readonly Field[]>();
const sources = new Map<string, string>(Object.entries(definitions));

/** Look up the fields of a message. Scalar type names give undefined. */
export const fieldsOfMessage = (name: string) => {
  const known = parsed.get(name);
  if (known) {
    return known;
  }
  const source = sources.get(name);
  if (source === undefined) {
    return;
  }
  const fields = source.split(" ").filter(Boolean).map(parseField);
  parsed.set(name, fields);
  return fields;
};
