# encoding: UTF-8
# Plugin da Paracatu Madeiras para o SketchUp. Este arquivo só registra o plugin; o resto fica na pasta paracatu_madeiras.
require 'sketchup.rb'
require 'extensions.rb'

module ParacatuMadeiras
  VERSAO = '__VERSAO__'.freeze
  ENDERECO = '__ENDERECO__'.freeze
  unless file_loaded?(__FILE__)
    ext = SketchupExtension.new('Paracatu Madeiras', File.join(File.dirname(__FILE__), 'paracatu_madeiras', 'principal'))
    ext.description = 'Módulos da Paracatu Madeiras dentro do SketchUp, ligados ao sistema da fábrica.'
    ext.version = VERSAO
    ext.creator = 'Paracatu Madeiras'
    Sketchup.register_extension(ext, true)
    file_loaded(__FILE__)
  end
end
