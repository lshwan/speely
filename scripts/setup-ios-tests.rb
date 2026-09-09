require 'xcodeproj'
project_path = 'ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |target| target.name == 'App' }
# Synthetic signing identity only for the isolated simulator; never device/release provisioning.
app.build_configurations.each do |config|
  next unless config.name == 'Debug'
  config.build_settings['CODE_SIGN_ENTITLEMENTS[sdk=iphonesimulator*]'] = 'SpeelyUITests/Simulator.entitlements'
end
tests = project.targets.find { |target| target.name == 'SpeelyUITests' }
unless tests
  tests = project.new_target(:ui_test_bundle, 'SpeelyUITests', :ios, '15.0')
  tests.add_dependency(app)
end
tests.build_configurations.each do |config|
  config.build_settings.merge!({
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'app.speely.diary.uitests',
    'GENERATE_INFOPLIST_FILE' => 'YES', 'SWIFT_VERSION' => '5.0',
    'TEST_TARGET_NAME' => 'App', 'TARGETED_DEVICE_FAMILY' => '1,2',
    'CODE_SIGNING_ALLOWED' => 'NO'
  })
end
group = project.main_group.find_subpath('SpeelyUITests', true)
group.set_source_tree('<group>')
group.set_path('SpeelyUITests')
file = group.files.find { |entry| entry.path == 'SpeelyUITests.swift' } || group.new_file('SpeelyUITests.swift')
tests.source_build_phase.add_file_reference(file, true)
project.root_object.attributes['TargetAttributes'] ||= {}
project.root_object.attributes['TargetAttributes'][tests.uuid] = {'TestTargetID' => app.uuid}
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.add_build_target(tests)
scheme.add_test_target(tests)
scheme.set_launch_target(app)
scheme.save_as(project_path, 'SpeelyUITests', true)
