@echo off
setlocal

set DIRNAME=%~dp0
set WRAPPER_JAR=%DIRNAME%gradle\wrapper\gradle-wrapper.jar

if exist "%WRAPPER_JAR%" (
  if defined JAVA_HOME (
    set "JAVA_EXE=%JAVA_HOME%\bin\java.exe"
  ) else (
    set "JAVA_EXE=java.exe"
  )
  "%JAVA_EXE%" -Xmx64m -Xms64m "-Dorg.gradle.appname=gradlew" -classpath "%WRAPPER_JAR%" org.gradle.wrapper.GradleWrapperMain %*
  exit /b %ERRORLEVEL%
)

where gradle >nul 2>nul
if %ERRORLEVEL%==0 (
  gradle %*
  exit /b %ERRORLEVEL%
)

echo ERROR: gradle-wrapper.jar not found and global 'gradle' is not installed. 1>&2
echo Open android-companion\ in Android Studio or run: gradle wrapper --gradle-version 8.9 1>&2
exit /b 1
