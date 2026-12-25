require 'fileutils'
require 'json'

Pod::Spec.new do |s|
  s.name           = 'ViperAudio'
  s.version        = '1.0.0'
  s.summary        = 'iOS AVAudioEngine + C++ ViPERDSP + JavaScriptCore custom source sandbox'
  s.description    = 'High-fidelity float32 audio engine with real-time DSP and isolated JS source sandbox.'
  s.license        = 'MIT'
  s.author         = 'ViperMusic'
  s.homepage       = 'https://github.com/local/viper-music'
  s.platforms      = { :ios => '16.0' }
  s.swift_version  = '5.9'
  s.source         = { :path => '.' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Sync native-dsp sources into local vendor-dsp directory so CocoaPods can compile them
  native_dsp_root = File.expand_path('../../../native-dsp', __dir__)
  vendor_dir = File.join(__dir__, 'vendor-dsp')
  FileUtils.rm_rf(vendor_dir)
  FileUtils.mkdir_p(vendor_dir)

  src_dir = File.join(native_dsp_root, 'src')
  if File.exist?(src_dir)
    FileUtils.cp_r(src_dir, File.join(vendor_dir, 'src'))
  end

  third_party_viper = File.join(native_dsp_root, 'third_party', 'ViPERDSP')
  has_viperdsp = File.exist?(File.join(third_party_viper, 'CMakeLists.txt'))
  if has_viperdsp
    FileUtils.mkdir_p(File.join(vendor_dir, 'third_party'))
    FileUtils.cp_r(third_party_viper, File.join(vendor_dir, 'third_party', 'ViPERDSP'))
  end

  source_patterns = [
    '*.{h,m,mm,swift}',
    'vendor-dsp/src/**/*.{hpp,cpp,c}'
  ]
  header_search_paths = ['"$(PODS_TARGET_SRCROOT)/vendor-dsp/src"']
  cpp_defs = '$(inherited)'

  if has_viperdsp
    source_patterns << 'vendor-dsp/third_party/ViPERDSP/**/*.{h,hpp,c,cpp}'
    header_search_paths << '"$(PODS_TARGET_SRCROOT)/vendor-dsp/third_party/ViPERDSP/include"'
    cpp_defs += ' HAS_VIPERDSP=1'
  end

  s.source_files = source_patterns
  s.public_header_files = 'ViperDSPBridge.h'
  s.private_header_files = 'vendor-dsp/**/*.{h,hpp}'

  s.frameworks = 'AVFoundation', 'AudioToolbox', 'Accelerate', 'MediaPlayer', 'JavaScriptCore'
  s.library = 'c++'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'CLANG_CXX_LIBRARY' => 'libc++',
    'GCC_PREPROCESSOR_DEFINITIONS' => cpp_defs,
    'HEADER_SEARCH_PATHS' => header_search_paths.join(' ')
  }
end
