export const PAYLOAD_TYPE_REQ        = 0x00; // Request (destination/source hashes + MAC)
export const PAYLOAD_TYPE_RESPONSE   = 0x01; // Response to REQ or ANON_REQ
export const PAYLOAD_TYPE_TXT_MSG    = 0x02; // Plain text message
export const PAYLOAD_TYPE_ACK        = 0x03; // Acknowledgment
export const PAYLOAD_TYPE_ADVERT     = 0x04; // Node advertisement
export const PAYLOAD_TYPE_GRP_TXT    = 0x05; // Group text message (unverified)
export const PAYLOAD_TYPE_GRP_DATA   = 0x06; // Group datagram (unverified)
export const PAYLOAD_TYPE_ANON_REQ   = 0x07; // Anonymous request
export const PAYLOAD_TYPE_PATH       = 0x08; // Returned path
export const PAYLOAD_TYPE_TRACE      = 0x09; // Trace a path, collecting SNR for each hop
export const PAYLOAD_TYPE_MULTIPART  = 0x0A; // Packet is part of a sequence of packets
export const PAYLOAD_TYPE_CONTROL    = 0x0B; // Control packet data (unencrypted)
// 0x0C–0x0E reserved
export const PAYLOAD_TYPE_RAW_CUSTOM = 0x0F; // Custom packet (raw bytes, custom encryption)
