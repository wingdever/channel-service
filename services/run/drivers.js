"use strict";

// Which platforms this service can host.
//
// Deliberately a literal list, not a directory scan. The old loader imported
// every driver it found under channels/, so starting QQ also pulled in the
// Feishu SDK. Adding a platform is now an explicit edit here.

import * as qq from "@channel-service/driver-qq";
import * as feishu from "@channel-service/driver-feishu";
import * as yunhu from "@channel-service/driver-yunhu";

export const drivers = [qq, feishu, yunhu];

export const types = drivers.map((d) => d.type);

export default { drivers, types };