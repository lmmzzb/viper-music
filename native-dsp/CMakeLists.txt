cmake_minimum_required(VERSION 3.16)
project(viper_dsp LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

option(VIPER_BUILD_CLI_TEST "Build standalone WAV test CLI" ON)

add_library(viper_dsp_core STATIC
  src/ViperEngineWrapper.cpp
)

target_include_directories(viper_dsp_core PUBLIC
  ${CMAKE_CURRENT_SOURCE_DIR}/src
)

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/third_party/ViPERDSP/CMakeLists.txt")
  message(STATUS "Detected third_party/ViPERDSP submodule — enabling HAS_VIPERDSP")
  add_subdirectory(third_party/ViPERDSP)
  target_link_libraries(viper_dsp_core PUBLIC ViPERDSP)
  target_compile_definitions(viper_dsp_core PUBLIC HAS_VIPERDSP=1)
endif()

if(APPLE)
  target_link_libraries(viper_dsp_core PUBLIC "-framework Accelerate")
endif()

if(VIPER_BUILD_CLI_TEST)
  add_executable(cli_wav_test tests/cli_wav_test.cpp)
  target_link_libraries(cli_wav_test PRIVATE viper_dsp_core)
endif()
