/**
 * The plugin and the shared tailcat core must throw the same error type: the
 * control route maps `RemoteAccessError.status` onto the HTTP response, so a
 * door error and a manager error have to be recognizable with one `instanceof`.
 * Re-export the core's class instead of defining a second, incompatible one.
 */
export { RemoteAccessError, errorMessage } from 'tailcat-webui/core';
