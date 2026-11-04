// Private large-value Keychain writer. Credentials arrive only over stdin.
import Foundation
import Security
if CommandLine.arguments.count != 3 { exit(64) }
let service = CommandLine.arguments[1]
let account = CommandLine.arguments[2]
let data = FileHandle.standardInput.readDataToEndOfFile()
if data.isEmpty || data.count > 4 * 1024 * 1024 { exit(65) }
let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service, kSecAttrAccount as String: account]
var status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
if status == errSecItemNotFound {
    var item = query
    item[kSecValueData as String] = data
    status = SecItemAdd(item as CFDictionary, nil)
}
if status != errSecSuccess { fputs("Keychain write failed (\(status))\n", stderr); exit(1) }
