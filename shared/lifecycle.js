'use strict';
// Each operation accepts only a validated numeric owner. Never forward a path,
// resource identifier, plan or Docker command from the web process.
module.exports=Object.freeze(['holdAccount','releaseAccount','stopAccount','purgeContainer',
    'purgeNetwork','purgeHome','purgeQuota','retireAccount']);
