require 'xcodeproj'
load 'scripts/build/setup-ios-tests.rb'
path = 'ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(path)
app = project.targets.find { |target| target.name == 'App' }
app_group = project.main_group.find_subpath('App', false)
source = app_group.files.find { |entry| entry.path == 'NativeOutboxKeyStore.swift' } || app_group.new_file('NativeOutboxKeyStore.swift')
app.source_build_phase.add_file_reference(source, true)
tests = project.targets.find { |target| target.name == 'SpeelyCryptoTests' } || project.new_target(:unit_test_bundle, 'SpeelyCryptoTests', :ios, '15.0')
tests.add_dependency(app) unless tests.dependencies.any? { |dependency| dependency.target == app }
tests.build_configurations.each do |config|
  config.build_settings.merge!({
    'PRODUCT_NAME' => '$(TARGET_NAME)', 'PRODUCT_BUNDLE_IDENTIFIER' => 'app.speely.diary.cryptotests',
    'GENERATE_INFOPLIST_FILE' => 'YES', 'SWIFT_VERSION' => '5.0', 'TARGETED_DEVICE_FAMILY' => '1,2',
    'TEST_HOST' => '$(BUILT_PRODUCTS_DIR)/App.app/App', 'BUNDLE_LOADER' => '$(TEST_HOST)',
    'CODE_SIGNING_ALLOWED' => 'NO'
  })
end
group = project.main_group.find_subpath('SpeelyCryptoTests', true)
group.set_source_tree('<group>'); group.set_path('SpeelyCryptoTests')
file = group.files.find { |entry| entry.path == 'SpeelyCryptoTests.swift' } || group.new_file('SpeelyCryptoTests.swift')
tests.source_build_phase.add_file_reference(file, true)
tests.source_build_phase.add_file_reference(source, true)
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app); scheme.add_build_target(tests); scheme.add_test_target(tests); scheme.set_launch_target(app)
scheme.save_as(path, 'SpeelyCryptoTests', true)
